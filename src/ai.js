// AI 相关：本地配置存取（含密钥加密）+ OpenRouter 流式请求。
// 只在 Electron 主进程里使用。
const fs = require('fs')

// 模型名和接口地址的默认值；用户没填时用这些，随时可在设置里改。
const DEFAULTS = {
  model: 'openai/gpt-4o-mini',
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
}

// 校验设置；不合法直接抛错（错误信息会显示给用户）。返回规整后的值。
function validateSettings({ model, endpoint }) {
  const m = (model || '').trim()
  const ep = (endpoint || '').trim()
  if (!m) throw new Error('模型名称不能为空')
  let url
  try {
    url = new URL(ep)
  } catch {
    throw new Error('接口地址格式不正确')
  }
  if (url.protocol !== 'https:') throw new Error('接口地址必须以 https:// 开头')
  return { model: m, endpoint: ep }
}

// 本地配置仓库。filePath 指向 userData 下的 json；safeStorage 是 Electron 的加密能力。
// 落盘的 json 只含 { encryptedApiKey, model, endpoint }，绝不写明文 Key。
function createConfigStore({ filePath, safeStorage }) {
  function readRaw() {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'))
    } catch {
      return {} // 文件不存在或损坏，都当作空配置
    }
  }
  function writeRaw(data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2))
  }

  return {
    // 给设置界面看的公开信息：不含 Key 本身，只告诉它有没有存过。
    getPublicSettings() {
      const raw = readRaw()
      return {
        model: raw.model || DEFAULTS.model,
        endpoint: raw.endpoint || DEFAULTS.endpoint,
        hasApiKey: Boolean(raw.encryptedApiKey),
      }
    },

    // 发请求时才解密拿明文 Key。没存过 Key 返回 null。
    getRequestConfig() {
      const raw = readRaw()
      if (!raw.encryptedApiKey) return null
      const apiKey = safeStorage.decryptString(Buffer.from(raw.encryptedApiKey, 'base64'))
      return {
        apiKey,
        model: raw.model || DEFAULTS.model,
        endpoint: raw.endpoint || DEFAULTS.endpoint,
      }
    },

    // 保存设置。apiKey 留空表示「不改 Key」，保留已存的那把。
    saveSettings({ apiKey, model, endpoint }) {
      const valid = validateSettings({ model, endpoint })
      const raw = readRaw()
      const next = {
        model: valid.model,
        endpoint: valid.endpoint,
        encryptedApiKey: raw.encryptedApiKey, // 默认沿用旧 Key
      }
      const key = (apiKey || '').trim()
      if (key) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('当前系统无法安全加密，暂时不能保存 API Key')
        }
        next.encryptedApiKey = safeStorage.encryptString(key).toString('base64')
      }
      writeRaw(next)
    },

    // 只清 Key，保留 model / endpoint。
    clearApiKey() {
      const raw = readRaw()
      delete raw.encryptedApiKey
      writeRaw(raw)
    },

    // 当前皮肤（assets 下的文件夹名）。没存过默认 gardevoir。
    getSkin() {
      return readRaw().skin || 'gardevoir'
    },
    saveSkin(id) {
      const raw = readRaw()
      raw.skin = String(id || 'gardevoir')
      writeRaw(raw)
    },
  }
}

// 把 HTTP 错误码翻译成友好中文；绝不把请求头/Key 放进错误里。
function httpError(status, detail) {
  const map = {
    401: 'API Key 无效或未授权（401）',
    402: '账户余额不足（402）',
    429: '请求太频繁了，稍等一下再试（429）',
  }
  const err = new Error(map[status] || `请求失败（HTTP ${status}）`)
  err.status = status
  if (detail) err.detail = detail
  return err
}

// 流式请求 OpenRouter，每收到一小段文字就回调 onDelta(delta)，最后返回完整回复。
// fetchImpl 可注入，方便以后测试；默认用全局 fetch。
async function streamChat({ apiKey, model, endpoint, messages, onDelta, signal, fetchImpl = fetch }) {
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  })

  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 500)
    } catch {
      /* 忽略读取失败 */
    }
    throw httpError(res.status, detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''

  // SSE 一行一行来，可能被网络切碎，所以攒到换行再处理；只认 data: 行。
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    let nl
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue

      const data = line.slice(5).trim()
      if (data === '[DONE]') return full
      try {
        const json = JSON.parse(data)
        const delta = json.choices && json.choices[0] && json.choices[0].delta
        const text = delta && delta.content
        if (text) {
          full += text
          if (onDelta) onDelta(text)
        }
      } catch {
        /* 不是完整 JSON 的行（如注释/心跳）直接跳过 */
      }
    }
  }
  return full
}

module.exports = { DEFAULTS, validateSettings, createConfigStore, streamChat }

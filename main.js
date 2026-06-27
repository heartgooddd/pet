const { app, BrowserWindow, screen, Menu, ipcMain, safeStorage, shell } = require('electron')
const path = require('path')
const { createConfigStore, streamChat } = require('./ai')

let win
let homeX = 0       // 起始位置（每次走完都回到这里）

// ===== 可调参数 =====
const WIN_W = 220
const WIN_H = 210
const STEP = 2
const TICK_MS = 30
const IDLE_MIN_MS = 4000
const IDLE_MAX_MS = 9000
const WALK_MIN = 80
const WALK_MAX = 220

// ===== 状态 =====
let state = 'idle'       // idle -> walkOut -> walkBack -> idle
let targetX = 0
let idleTimer = null
let paused = false       // 用户手动暂停
let dragging = false     // 正在被鼠标拖动
let dragOffset = { x: 0, y: 0 }
let dragLoop = null
let chatWin = null       // 聊天窗口（只开一个）
let settingsWin = null   // AI 设置窗口（只开一个）
let configStore = null   // 本地 AI 配置（app ready 后创建）
let chatHistory = []     // 最近的对话，用于多轮上下文
let chatBusy = false     // 同一时间只处理一个 AI 请求

// 桌宠的人设：让 AI 用 Gardevoir 的口吻回答（人设不是隐私配置，写在这里没问题）
const SYSTEM_PROMPT =
  '你是用户桌面上的宠物精灵 Gardevoir，性格温柔、俏皮又贴心。' +
  '请用简短自然的中文口语回答，像好朋友一样陪用户聊天，偶尔用一点可爱的颜文字，但不要啰嗦。'

function rand(min, max) {
  return Math.random() * (max - min) + min
}

function startIdle() {
  state = 'idle'
  win.webContents.send('anim', { name: 'scratch', facing: 'left' })
  clearTimeout(idleTimer)
  idleTimer = setTimeout(startWalk, rand(IDLE_MIN_MS, IDLE_MAX_MS))
}

function startWalk() {
  if (paused || dragging) return
  const direction = Math.random() < 0.5 ? -1 : 1
  const distance = rand(WALK_MIN, WALK_MAX)

  const screenW = screen.getPrimaryDisplay().workAreaSize.width
  targetX = homeX + direction * distance
  targetX = Math.max(0, Math.min(screenW - WIN_W, targetX))
  targetX = Math.round(targetX)

  state = 'walkOut'
  win.webContents.send('anim', { name: 'walk', facing: direction === 1 ? 'right' : 'left' })
}

function tick() {
  if (paused || dragging) return   // 暂停或拖动时，自动走动暂时让路
  if (state === 'idle') return

  const [x, y] = win.getPosition()
  const goalX = (state === 'walkOut') ? targetX : homeX

  if (Math.abs(goalX - x) <= STEP) {
    win.setPosition(goalX, y)
    if (state === 'walkOut') {
      state = 'walkBack'
      const facing = goalX >= homeX ? 'left' : 'right'
      win.webContents.send('anim', { name: 'walk', facing })
    } else {
      startIdle()
    }
    return
  }

  const dir = goalX > x ? 1 : -1
  win.setPosition(x + dir * STEP, y)
}

function setPaused(p) {
  paused = p
  win.webContents.send('pause', p)
  if (p) {
    clearTimeout(idleTimer)
  } else if (state === 'idle') {
    startIdle()
  }
}

// ===== 拖动 =====
// 思路：记下"光标与窗口左上角的偏差"，然后每帧把窗口挪到 光标-偏差，
// 这样你最初按住的那个点会一直待在光标下面。
function dragStart() {
  dragging = true
  clearTimeout(idleTimer)
  state = 'idle'
  win.webContents.send('anim', { name: 'scratch', facing: 'left' }) // 被拎起来时安静站着

  const cursor = screen.getCursorScreenPoint()
  const [wx, wy] = win.getPosition()
  dragOffset = { x: cursor.x - wx, y: cursor.y - wy }

  if (dragLoop) clearInterval(dragLoop)
  dragLoop = setInterval(() => {
    const c = screen.getCursorScreenPoint()
    win.setPosition(Math.round(c.x - dragOffset.x), Math.round(c.y - dragOffset.y))
  }, 16)
}

function dragEnd() {
  dragging = false
  if (dragLoop) { clearInterval(dragLoop); dragLoop = null }
  homeX = win.getPosition()[0] // 松手处变成新的“家”
  if (!paused) startIdle()     // 从新位置继续待机
}

// 打开聊天窗口（已开则聚焦，不重复开）
function openChatWindow() {
  if (chatWin && !chatWin.isDestroyed()) {
    chatWin.focus()
    return
  }
  chatWin = new BrowserWindow({
    width: 360,
    height: 520,
    resizable: false,
    frame: false,
    transparent: true,    // 配合 CSS 圆角
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
    },
  })
  chatWin.loadFile('chat.html')
  chatWin.on('closed', () => { chatWin = null })
}

// 打开 AI 设置窗口（已开则聚焦，不重复开）
function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.focus()
    return
  }
  settingsWin = new BrowserWindow({
    width: 440,
    height: 470,
    resizable: false,
    frame: false,
    transparent: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
    },
  })
  settingsWin.loadFile('settings.html')
  settingsWin.on('closed', () => { settingsWin = null })
}

function showContextMenu() {
  const menu = Menu.buildFromTemplate([
    { label: '打招呼', click: () => win.webContents.send('greet', '你好呀') },
    { label: '聊天…', click: openChatWindow },
    { label: 'AI 设置…', click: openSettingsWindow },
    { label: paused ? '继续' : '暂停', click: () => setPaused(!paused) },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ])
  menu.popup({ window: win })
}

function createWindow() {
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // 关闭 webSecurity 以便用 canvas 读取本地图片像素做透明检测。
      // 本应用只加载本地文件，故安全；以后若加载网络内容需重新评估。
      webSecurity: false,
    },
  })

  win.setAlwaysOnTop(true, 'floating')
  // 默认让鼠标穿透；forward:true 让 mousemove 仍能传给页面，
  // 页面据此判断光标是否在身体上，再决定要不要临时关掉穿透。
  win.setIgnoreMouseEvents(true, { forward: true })

  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize
  homeX = Math.round(sw / 2 - WIN_W / 2)
  const homeY = Math.round(sh * 0.7)
  win.setPosition(homeX, homeY)

  win.loadFile('index.html')

  win.webContents.on('did-finish-load', () => {
    startIdle()
    setInterval(tick, TICK_MS)
  })
}

ipcMain.on('show-menu', showContextMenu)
ipcMain.on('set-ignore', (_e, ignore) => win.setIgnoreMouseEvents(ignore, { forward: true }))
ipcMain.on('drag-start', dragStart)
ipcMain.on('drag-end', dragEnd)

// 收到聊天消息 -> 请求 OpenRouter -> 把回复一段段流式送回聊天窗口。
ipcMain.on('chat-send', async (e, text) => {
  const sender = e.sender
  if (chatBusy) return                 // 同一时间只处理一个请求
  const message = (text || '').trim()
  if (!message) return

  const cfg = configStore && configStore.getRequestConfig()
  if (!cfg) {                          // 还没配置 Key，提示去设置
    sender.send('chat:error', { code: 'missing_config', message: '还没填 API Key，先去「AI 设置」配置一下吧～' })
    return
  }

  chatBusy = true
  const userMsg = { role: 'user', content: message }
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...chatHistory, userMsg]
  sender.send('chat:start')

  let reply = ''
  try {
    reply = await streamChat({
      apiKey: cfg.apiKey,
      model: cfg.model,
      endpoint: cfg.endpoint,
      messages,
      onDelta: (delta) => { if (!sender.isDestroyed()) sender.send('chat:delta', delta) },
    })
    if (reply.trim()) {                // 成功且非空，才记入上下文
      chatHistory.push(userMsg, { role: 'assistant', content: reply })
      if (chatHistory.length > 20) chatHistory = chatHistory.slice(-20)
    }
    if (!sender.isDestroyed()) sender.send('chat:done')
  } catch (err) {
    if (!sender.isDestroyed()) {
      sender.send('chat:error', {
        code: err.status ? String(err.status) : 'error',
        message: err.message || '请求出错了',
        partial: reply,
      })
    }
  } finally {
    chatBusy = false
  }
})

ipcMain.on('chat-close', () => {
  if (chatWin && !chatWin.isDestroyed()) chatWin.close()
})

// 从聊天窗口里点「打开设置」也能弹出设置窗
ipcMain.on('open-settings', openSettingsWindow)

// 设置窗口的存取接口（全部走主进程，密钥不出主进程）
ipcMain.handle('settings:get', () => configStore.getPublicSettings())
ipcMain.handle('settings:save', (_e, data) => {
  configStore.saveSettings(data)
  return configStore.getPublicSettings()
})
ipcMain.handle('settings:clear-key', () => {
  configStore.clearApiKey()
  return configStore.getPublicSettings()
})
ipcMain.on('settings-close', () => {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close()
})
ipcMain.on('open-external', (_e, url) => {
  if (typeof url === 'string' && url.startsWith('https://')) shell.openExternal(url)
})

app.whenReady().then(() => {
  configStore = createConfigStore({
    filePath: path.join(app.getPath('userData'), 'ai-settings.json'),
    safeStorage,
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

const { app, BrowserWindow, screen, Menu, Tray, nativeImage, ipcMain, safeStorage, shell, globalShortcut } = require('electron')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { createConfigStore, streamChat } = require('./ai')

let win
let homeX = 0       // 起始位置（每次走完都回到这里）

// ===== 可调参数 =====
const WIN_W = 220
const WIN_H = 210
const STEP = 1        // 走动速度（像素/帧）：调慢，走得更从容
const TICK_MS = 30
const IDLE_MIN_MS = 4000
const IDLE_MAX_MS = 9000
const WALK_MIN = 80
const WALK_MAX = 220

// 本地状态服务端口：Claude Code 的 hooks 会往这里 POST 工作状态（见 claude-pet-hook.sh）
const STATUS_PORT = Number(process.env.PET_STATUS_PORT) || 51766

// 全局快捷键：显示/隐藏桌宠。
// 用 ⌘⌥P（Command+Option+P）：带 ⌘ 的全局键不容易被启动器/窗口管理器（Raycast、
// Alfred、Rectangle、Magnet 等）抢走；⌃⌥ 组合常被这些工具占用，导致按键收不到。
const TOGGLE_SHORTCUT = 'Command+Alt+P'

// 皮肤素材根目录（main.js 在 src/ 下，素材在上一级的 assets/）
const ASSETS_DIR = path.join(__dirname, '..', 'assets')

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
let claudeBusy = false   // Claude Code 工作/等待中为 true，期间桌宠站定不乱走
let doneTimer = null      // “搞定了”庆祝结束后恢复待机的计时器
let currentSkin = 'gardevoir'  // 当前皮肤文件夹名（app ready 后从配置读出）
let tray = null          // 菜单栏（托盘）图标

// 桌宠的人设：让 AI 用 Gardevoir 的口吻回答（人设不是隐私配置，写在这里没问题）
const SYSTEM_PROMPT =
  '你是用户桌面上的宠物精灵 Gardevoir，性格温柔、俏皮又贴心。' +
  '请用简短自然的中文口语回答，像好朋友一样陪用户聊天，偶尔用一点可爱的颜文字，但不要啰嗦。\n' +
  '【非常重要·必须遵守】你没有联网能力，也无法获取任何实时或最新信息——' +
  '包括今天的比赛/比分、新闻、天气、股价、汇率、热搜、某人现状等。' +
  '遇到这类问题，要诚实承认你查不到、不知道，绝对不许编造比分、数据、事实，' +
  '也绝对不许谎称自己"联网查过""偷偷搜了"——你根本不能上网。' +
  '不确定的事就说不确定，可以用可爱的口吻表达，但内容必须真实，宁可说"我不知道"也不要瞎编。'

// 模型不知道当前日期，每次请求时把"现在"告诉它，避免它凭空编造时间。
function buildSystemPrompt() {
  const now = new Date()
  const today = now.toLocaleDateString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
  })
  return SYSTEM_PROMPT +
    `\n（系统提示：现在是${today}。回答涉及日期、时间、"今天/最近"之类的问题时以此为准，不要自己猜。）`
}

// ===== 智能联网 =====
// 只有问到实时/外部信息时，才给模型加 :online 后缀走 OpenRouter 联网搜索；
// 日常闲聊用基础模型，不产生搜索费、也更快。
const REALTIME_RE = new RegExp(
  '新闻|头条|热搜|热点|资讯|最新消息|最新进展|比分|赛果|赛程|比赛|球赛|联赛|世界杯|欧冠|英超|nba|' +
  '天气|气温|下雨|降雨|台风|股价|股票|大盘|指数|涨跌|汇率|油价|金价|币价|比特币|行情|股市|' +
  '发布会|上映|开奖|彩票|疫情|确诊|实时|现在.*怎么样|' +
  '搜一下|搜一搜|查一下|查查|搜索|帮我查|上网查|百度一下|谷歌|google|' +
  '最近.*(新闻|消息|情况|动态|进展)|今天.*(比赛|比分|天气|新闻|股|价|行情)',
  'i'
)

function pickModel(baseModel, message) {
  if (/:online$/i.test(baseModel)) return baseModel            // 用户已手动开了全程联网
  return REALTIME_RE.test(message || '') ? baseModel + ':online' : baseModel
}

function rand(min, max) {
  return Math.random() * (max - min) + min
}

// 待机时随机挑选的“小动作”（都是原地动画）；scratch 权重大一些，更自然。
const IDLE_POSES = ['scratch', 'scratch', 'scratch', 'wave', 'roll']

// 让桌宠静止：冻结在单帧、不循环（工作时用）。
function freezePet() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('anim', { name: 'scratch', facing: 'left', still: true })
  }
}

function startIdle() {
  state = 'idle'
  const pose = IDLE_POSES[Math.floor(Math.random() * IDLE_POSES.length)]
  const facing = Math.random() < 0.5 ? 'left' : 'right'
  win.webContents.send('anim', { name: pose, facing })
  clearTimeout(idleTimer)
  idleTimer = setTimeout(nextActivity, rand(IDLE_MIN_MS, IDLE_MAX_MS))
}

// 待机计时到了：自己编排下一步——约一半概率走两步，否则换个小动作。
function nextActivity() {
  if (paused || dragging || claudeBusy) return
  if (Math.random() < 0.45) startWalk()
  else startIdle()
}

function startWalk() {
  if (paused || dragging || claudeBusy) return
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
  if (paused || dragging || claudeBusy) return   // 暂停 / 拖动 / Claude 工作中，自动走动暂时让路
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
  } else if (claudeBusy) {
    freezePet()
  } else if (state === 'idle') {
    startIdle()
  }
}

// ===== 皮肤 =====
// 扫描 assets/ 下所有合法皮肤（含 frames/scratch 的文件夹），读 pet.json 取显示名。
function listSkins() {
  let names = []
  try {
    names = fs.readdirSync(ASSETS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch (_) {
    return []
  }

  const skins = []
  for (const id of names) {
    if (!fs.existsSync(path.join(ASSETS_DIR, id, 'frames', 'scratch'))) continue
    let displayName = id
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, id, 'pet.json'), 'utf8'))
      if (meta.displayName) displayName = meta.displayName
    } catch (_) { /* 没有 pet.json 就用文件夹名 */ }
    skins.push({ id, displayName })
  }
  return skins
}

function switchSkin(id) {
  if (!id || id === currentSkin) return
  currentSkin = id
  configStore.saveSkin(id)                                  // 记住选择，下次启动沿用
  if (win && !win.isDestroyed()) win.webContents.send('skin', id)
  if (tray) tray.setImage(buildTrayIcon())                  // 托盘图标也跟着换
}

// ===== 显示 / 隐藏（全局快捷键用）=====
function togglePetVisibility() {
  if (!win || win.isDestroyed()) return
  const visible = win.isVisible()
  console.log(`[pet] 切换显隐：${visible ? '隐藏' : '显示'}`)
  if (visible) {
    win.hide()
  } else {
    win.showInactive()                                       // 显示但不抢走当前 App 的焦点
    win.setAlwaysOnTop(true, 'floating')
  }
}

// ===== 菜单栏（托盘）图标 =====
// 不依赖全局快捷键的「显示/隐藏」兜底入口：左键点击切换显隐，右键弹菜单。
function buildTrayIcon() {
  const p = path.join(ASSETS_DIR, currentSkin, 'frames', 'scratch', '01.png')
  let img = nativeImage.createFromPath(p)
  if (!img.isEmpty()) img = img.resize({ width: 18, height: 18 })
  return img
}

function createTray() {
  tray = new Tray(buildTrayIcon())
  tray.setToolTip('桌宠 · 点击显示/隐藏')
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: togglePetVisibility },
    { label: '聊天…', click: openChatWindow },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ])
  tray.on('click', togglePetVisibility)                       // 左键：直接切换显隐
  tray.on('right-click', () => tray.popUpContextMenu(menu))   // 右键：弹菜单
}

// ===== Claude Code 工作状态 =====
// 收到 hooks 转来的状态后：更新头顶气泡，并让桌宠站定 / 庆祝 / 恢复待机。
function sendStatus(s) {
  if (win && !win.isDestroyed()) win.webContents.send('pet-status', s)
}

function setPetStatus(s) {
  if (!win || win.isDestroyed()) return
  clearTimeout(doneTimer)

  if (s === 'working' || s === 'waiting') {
    claudeBusy = true
    clearTimeout(idleTimer)                         // 停下自动走动
    state = 'idle'
    freezePet()                                     // 你工作时，桌宠静止不动
    sendStatus(s)
  } else if (s === 'done') {
    claudeBusy = true                               // 庆祝期间先别乱走
    clearTimeout(idleTimer)
    state = 'idle'
    win.webContents.send('anim', { name: 'cheer', facing: 'left' })
    sendStatus('done')
    doneTimer = setTimeout(() => {                  // 庆祝结束 -> 清气泡 + 恢复待机
      claudeBusy = false
      sendStatus('idle')
      if (!paused && !dragging) startIdle()
    }, 2800)
  } else {                                          // idle / 未知 -> 复位
    claudeBusy = false
    sendStatus('idle')
    if (!paused && !dragging) startIdle()
  }
}

// 只监听本机回环地址（127.0.0.1），外部网络访问不到；
// 唯一职责：把 Claude Code hooks POST 来的状态转给渲染层。
function startStatusServer() {
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/status') {
      let body = ''
      req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy() })
      req.on('end', () => {
        let s = 'idle'
        try { s = String(JSON.parse(body || '{}').state || 'idle') } catch (_) {}
        setPetStatus(s)
        res.writeHead(204); res.end()
      })
      return
    }
    if (req.method === 'GET' && req.url === '/ping') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok')
      return
    }
    res.writeHead(404); res.end()
  })
  server.on('error', (err) => console.error('[pet] 状态服务启动失败：', err.message))
  server.listen(STATUS_PORT, '127.0.0.1', () => {
    console.log(`[pet] 状态服务已就绪：http://127.0.0.1:${STATUS_PORT}（供 Claude Code hooks 调用）`)
  })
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
  if (claudeBusy) freezePet()  // 工作中：放下后继续静止
  else if (!paused) startIdle() // 否则从新位置继续待机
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
      preload: path.join(__dirname, 'preload', 'chat-preload.js'),
    },
  })
  chatWin.loadFile('renderer/chat.html')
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
      preload: path.join(__dirname, 'preload', 'settings-preload.js'),
    },
  })
  settingsWin.loadFile('renderer/settings.html')
  settingsWin.on('closed', () => { settingsWin = null })
}

function showContextMenu() {
  const skinItems = listSkins().map((s) => ({
    label: s.displayName,
    type: 'radio',
    checked: s.id === currentSkin,
    click: () => switchSkin(s.id),
  }))
  const menu = Menu.buildFromTemplate([
    { label: '打招呼', click: () => win.webContents.send('greet', '你好呀') },
    { label: '聊天…', click: openChatWindow },
    { label: '更换皮肤', submenu: skinItems.length ? skinItems : [{ label: '（没有可用皮肤）', enabled: false }] },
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
      preload: path.join(__dirname, 'preload', 'pet-preload.js'),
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

  // 把当前皮肤通过 URL hash 注入，渲染层首屏就用对皮肤，避免闪一下默认皮肤
  win.loadFile('renderer/index.html', { hash: currentSkin })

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
  const messages = [{ role: 'system', content: buildSystemPrompt() }, ...chatHistory, userMsg]
  const model = pickModel(cfg.model, message)   // 实时问题自动联网
  sender.send('chat:start')

  let reply = ''
  try {
    reply = await streamChat({
      apiKey: cfg.apiKey,
      model,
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
  currentSkin = configStore.getSkin()        // 读出上次选的皮肤
  createWindow()
  startStatusServer()
  createTray()                               // 菜单栏图标（快捷键的可靠兜底）

  // 全局快捷键：显示/隐藏桌宠
  const ok = globalShortcut.register(TOGGLE_SHORTCUT, togglePetVisibility)
  console.log(`[pet] 快捷键 ${TOGGLE_SHORTCUT}: register=${ok}, isRegistered=${globalShortcut.isRegistered(TOGGLE_SHORTCUT)}`)
  if (!ok) console.error(`[pet] 快捷键 ${TOGGLE_SHORTCUT} 注册失败（可能被其它程序占用）`)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  app.quit()
})

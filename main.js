const { app, BrowserWindow, screen } = require('electron')
const path = require('path')

let win
let homeX = 0       // 起始位置（每次走完都回到这里）

// ===== 可调参数（想改桌宠性格，调这里就行）=====
const STEP = 2            // 每次移动几像素（越大走得越快）
const TICK_MS = 30        // 移动刷新间隔（毫秒，越小越顺滑）
const IDLE_MIN_MS = 4000  // 待机最少停多久（毫秒）
const IDLE_MAX_MS = 9000  // 待机最多停多久
const WALK_MIN = 80       // 单程最短走多远（像素）
const WALK_MAX = 220      // 单程最长走多远

// ===== 状态机：idle(待机) -> walkOut(走出去) -> walkBack(走回来) -> idle =====
let state = 'idle'
let targetX = 0           // walkOut 要走到的横坐标
let idleTimer = null

function rand(min, max) {
  return Math.random() * (max - min) + min
}

// 切到"待机"：通知页面播放 scratch，并安排隔一会儿再去走动
function startIdle() {
  state = 'idle'
  win.webContents.send('anim', { name: 'scratch', facing: 'left' })
  idleTimer = setTimeout(startWalk, rand(IDLE_MIN_MS, IDLE_MAX_MS))
}

// 切到"走出去"：随机选方向和距离，并保证不会走出屏幕
function startWalk() {
  const direction = Math.random() < 0.5 ? -1 : 1   // -1=向左, 1=向右
  const distance = rand(WALK_MIN, WALK_MAX)

  const screenW = screen.getPrimaryDisplay().workAreaSize.width
  const winW = win.getBounds().width
  targetX = homeX + direction * distance
  targetX = Math.max(0, Math.min(screenW - winW, targetX)) // 夹在屏幕内

  state = 'walkOut'
  win.webContents.send('anim', { name: 'walk', facing: direction === 1 ? 'right' : 'left' })
}

// 每隔 TICK_MS 推进一步移动；走动时才动，待机时什么都不做
function tick() {
  if (state === 'idle') return

  const [x, y] = win.getPosition()
  const goalX = (state === 'walkOut') ? targetX : homeX

  // 到达目标（差距小于一步）就吸附到位，并切换下一个状态
  if (Math.abs(goalX - x) <= STEP) {
    win.setPosition(goalX, y)
    if (state === 'walkOut') {
      state = 'walkBack'
      // 回程方向与去程相反，朝向也跟着翻
      const facing = goalX >= homeX ? 'left' : 'right'
      win.webContents.send('anim', { name: 'walk', facing })
    } else {
      startIdle() // 回到家了，继续待机
    }
    return
  }

  const dir = goalX > x ? 1 : -1
  win.setPosition(x + dir * STEP, y)
}

function createWindow() {
  win = new BrowserWindow({
    width: 160,
    height: 160,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  win.setAlwaysOnTop(true, 'floating')

  // 把"家"安在屏幕水平居中、偏下的位置，左右都有走动空间
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize
  homeX = Math.round(sw / 2 - 80)
  const homeY = Math.round(sh * 0.7)
  win.setPosition(homeX, homeY)

  win.loadFile('index.html')

  // 等页面加载好（监听已就绪）再开始行为，确保第一条指令不会丢
  win.webContents.on('did-finish-load', () => {
    startIdle()
    setInterval(tick, TICK_MS)
  })
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

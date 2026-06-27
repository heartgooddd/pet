const { app, BrowserWindow, screen, Menu, ipcMain } = require('electron')
const path = require('path')

let win
let homeX = 0       // 起始位置（每次走完都回到这里）

// ===== 可调参数 =====
const WIN_W = 220        // 窗口宽（比桌宠大，给气泡留空间）
const WIN_H = 210        // 窗口高（顶部留空放气泡，桌宠贴在底部）
const STEP = 2           // 每次移动几像素（越大走得越快）
const TICK_MS = 30       // 移动刷新间隔（毫秒，越小越顺滑）
const IDLE_MIN_MS = 4000 // 待机最少停多久
const IDLE_MAX_MS = 9000 // 待机最多停多久
const WALK_MIN = 80      // 单程最短走多远（像素）
const WALK_MAX = 220     // 单程最长走多远

// ===== 状态机：idle -> walkOut -> walkBack -> idle =====
let state = 'idle'
let targetX = 0
let idleTimer = null
let paused = false       // 是否被用户暂停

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
  if (paused) return
  const direction = Math.random() < 0.5 ? -1 : 1   // -1=左, 1=右
  const distance = rand(WALK_MIN, WALK_MAX)

  const screenW = screen.getPrimaryDisplay().workAreaSize.width
  targetX = homeX + direction * distance
  targetX = Math.max(0, Math.min(screenW - WIN_W, targetX)) // 不走出屏幕
  targetX = Math.round(targetX)                              // 取整，setPosition 只收整数

  state = 'walkOut'
  win.webContents.send('anim', { name: 'walk', facing: direction === 1 ? 'right' : 'left' })
}

function tick() {
  if (paused) return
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

// 暂停/继续：冻结或恢复 移动 + 动画
function setPaused(p) {
  paused = p
  win.webContents.send('pause', p)
  if (p) {
    clearTimeout(idleTimer) // 暂停时别让它偷偷开始走
  } else if (state === 'idle') {
    startIdle()             // 恢复后重新计时
  }
}

// 右键时弹出的原生菜单
function showContextMenu() {
  const menu = Menu.buildFromTemplate([
    { label: '打招呼', click: () => win.webContents.send('greet', '你好呀') },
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
    },
  })

  win.setAlwaysOnTop(true, 'floating')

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

// 收到页面的"右键了"消息，弹原生菜单
ipcMain.on('show-menu', showContextMenu)

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

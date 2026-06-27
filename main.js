const { app, BrowserWindow } = require('electron')

function createWindow() {
  const win = new BrowserWindow({
    width: 160,
    height: 160,
    transparent: true,    // 窗口背景透明
    frame: false,         // 去掉标题栏和边框
    resizable: false,     // 固定大小，不能缩放
    hasShadow: false,     // 去掉窗口阴影，避免透明区域有灰框
    alwaysOnTop: true,    // 浮在所有窗口最上面
    skipTaskbar: true,    // 不在程序坞/任务栏占位
  })

  // 让它浮在最上层（包括全屏应用之上）
  win.setAlwaysOnTop(true, 'floating')

  win.loadFile('index.html')
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // Mac 习惯：窗口关掉后程序一般还留着，这里直接退出方便测试
  app.quit()
})

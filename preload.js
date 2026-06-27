const { contextBridge, ipcRenderer } = require('electron')

// 页面 <-> 主进程 之间的安全通道
contextBridge.exposeInMainWorld('petAPI', {
  // 主进程 -> 页面：该播哪组动画、朝哪边
  onAnim: (callback) => ipcRenderer.on('anim', (_event, data) => callback(data)),

  // 页面 -> 主进程：右键了，请弹出原生菜单
  showMenu: () => ipcRenderer.send('show-menu'),

  // 主进程 -> 页面：显示一句话气泡
  onGreet: (callback) => ipcRenderer.on('greet', (_event, text) => callback(text)),

  // 主进程 -> 页面：暂停/继续动画
  onPause: (callback) => ipcRenderer.on('pause', (_event, paused) => callback(paused)),
})

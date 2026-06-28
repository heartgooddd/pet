const { contextBridge, ipcRenderer } = require('electron')

// 页面 <-> 主进程 之间的安全通道
contextBridge.exposeInMainWorld('petAPI', {
  // 主进程 -> 页面
  onAnim: (callback) => ipcRenderer.on('anim', (_event, data) => callback(data)),
  onGreet: (callback) => ipcRenderer.on('greet', (_event, text) => callback(text)),
  onPause: (callback) => ipcRenderer.on('pause', (_event, paused) => callback(paused)),
  onPetStatus: (callback) => ipcRenderer.on('pet-status', (_event, state) => callback(state)),
  onSkin: (callback) => ipcRenderer.on('skin', (_event, id) => callback(id)),

  // 页面 -> 主进程
  showMenu: () => ipcRenderer.send('show-menu'),
  setIgnore: (ignore) => ipcRenderer.send('set-ignore', ignore), // 是否让鼠标穿透
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
})

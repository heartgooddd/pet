const { contextBridge, ipcRenderer } = require('electron')

// 把一个安全的小接口暴露给页面：页面可以注册"收到动作指令时该做什么"。
// 主进程(main.js)用 webContents.send('anim', ...) 发指令，这里负责转交给页面。
contextBridge.exposeInMainWorld('petAPI', {
  onAnim: (callback) => ipcRenderer.on('anim', (_event, data) => callback(data)),
})

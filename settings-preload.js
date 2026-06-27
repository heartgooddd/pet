const { contextBridge, ipcRenderer } = require('electron')

// 设置窗口 <-> 主进程：只暴露这几个口子，不给页面碰 Electron 或明文 Key。
contextBridge.exposeInMainWorld('settingsAPI', {
  get: () => ipcRenderer.invoke('settings:get'),              // 取当前配置（不含 Key）
  save: (data) => ipcRenderer.invoke('settings:save', data),  // 保存
  clearKey: () => ipcRenderer.invoke('settings:clear-key'),   // 清除 Key
  close: () => ipcRenderer.send('settings-close'),            // 关闭窗口
  openExternal: (url) => ipcRenderer.send('open-external', url), // 用系统浏览器打开链接
})

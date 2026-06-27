const { contextBridge, ipcRenderer } = require('electron')

// 聊天窗口 <-> 主进程
contextBridge.exposeInMainWorld('chatAPI', {
  send: (text) => ipcRenderer.send('chat-send', text),               // 发消息给"大脑"
  onReply: (callback) => ipcRenderer.on('chat-reply', (_e, text) => callback(text)), // 收到回复
  close: () => ipcRenderer.send('chat-close'),                       // 关闭聊天窗口
})

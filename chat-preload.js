const { contextBridge, ipcRenderer } = require('electron')

// 把一个主进程事件包成「订阅函数」，返回值是取消订阅的函数。
function subscribe(channel) {
  return (callback) => {
    const listener = (_e, payload) => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

// 聊天窗口 <-> 主进程
contextBridge.exposeInMainWorld('chatAPI', {
  send: (text) => ipcRenderer.send('chat-send', text),   // 发消息给「大脑」
  close: () => ipcRenderer.send('chat-close'),           // 关闭聊天窗口
  openSettings: () => ipcRenderer.send('open-settings'), // 打开 AI 设置

  // 流式回复的几个事件
  onStart: subscribe('chat:start'),   // 开始生成
  onDelta: subscribe('chat:delta'),   // 收到一小段文字
  onDone: subscribe('chat:done'),     // 生成完成
  onError: subscribe('chat:error'),   // 出错 / 未配置
})

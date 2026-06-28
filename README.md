# 桌面宠物 · Desktop Pet 🧚

一只住在你 Mac 桌面上的精灵 **Gardevoir（沙奈朵）**。它会自己在桌面上溜达、待机，可以用鼠标拎着到处放，右键还能叫出菜单——最特别的是，它能接入大语言模型，**用 Gardevoir 的口吻跟你实时聊天**。

基于 [Electron](https://www.electronjs.org/) 开发，纯本地运行，API Key 加密存储，绝不上传。

---

## ✨ 功能特性

- 🚶 **自己会动**：在桌面上随机来回走动、待机（idle），动画逐帧播放。
- 🖱️ **可拖动**：在身体上按住左键即可把它拎到任意位置，松手处成为新的「家」。
- 👻 **透明穿透**：通过逐像素透明度检测，只有点到「身体」才可交互，点到透明区域会自动穿透到桌面下方的窗口。
- 🪟 **始终置顶**、不占任务栏，安静地待在你工作区的角落。
- 🖱️ **原生右键菜单**：打招呼 / 聊天 / AI 设置 / 暂停继续 / 退出。
- 💬 **真实 AI 聊天**：iMessage 风格的聊天窗口，接入 [OpenRouter](https://openrouter.ai/)，**流式**逐字返回回复，支持多轮上下文。
- 🔐 **密钥安全**：API Key 用 Electron `safeStorage` 加密后存到系统 userData 目录，磁盘上**没有明文**，也不在仓库里。

---

## 🛠️ 技术栈

| 部分 | 说明 |
| --- | --- |
| 运行时 | [Electron](https://www.electronjs.org/) `^42.5.0` |
| 主进程 | [`src/main.js`](src/main.js) — 窗口、动画状态机、拖动、右键菜单、IPC |
| AI 模块 | [`src/ai.js`](src/ai.js) — 配置存取（含密钥加密）+ OpenRouter 流式请求 |
| 渲染层 | [`renderer/index.html`](renderer/index.html)（桌宠本体）/ [`renderer/chat.html`](renderer/chat.html)（聊天）/ [`renderer/settings.html`](renderer/settings.html)（设置） |
| 通信 | [`src/preload/`](src/preload/) 下的 `*-preload.js` 通过 `contextBridge` 暴露受限 IPC，密钥不出主进程 |

---

## 🚀 快速开始

### 环境要求

- macOS（窗口透明 / 置顶等特性面向 Mac 调校）
- [Node.js](https://nodejs.org/)（建议 18+）与 npm

### 安装与运行

```bash
# 1. 克隆仓库
git clone https://github.com/heartgooddd/pet.git
cd pet

# 2. 安装依赖（node_modules 未入库，需要本地安装）
npm install

# 3. 启动
npm start
```

启动后，Gardevoir 会出现在屏幕中下方，开始自己溜达。

---

## 🤖 配置 AI 聊天

聊天功能需要一个 [OpenRouter](https://openrouter.ai/) API Key：

1. 右键桌宠 → **AI 设置…**
2. 填入 **API Key**（必填），可选地修改 **模型** 与 **接口地址**：
   - 默认模型：`openai/gpt-4o-mini`
   - 默认接口：`https://openrouter.ai/api/v1/chat/completions`
3. 保存后，右键 → **聊天…** 即可开始对话。

> 🔒 **关于密钥安全**
> API Key 会经 Electron `safeStorage` 加密，存放于系统 `userData/ai-settings.json`，磁盘上只有密文。发请求时才在主进程内临时解密，密钥不会进入渲染进程，也被 `.gitignore` 排除，**不会被提交到 Git**。

---

## 🎮 交互方式

| 操作 | 效果 |
| --- | --- |
| 左键按住身体拖动 | 把桌宠搬到任意位置 |
| 右键身体 | 弹出菜单：打招呼 / 聊天 / AI 设置 / 暂停·继续 / 退出 |
| 点击透明区域 | 自动穿透，不影响下方窗口 |
| 「暂停」 | 让它停在原地不再自动走动 |

---

## 📁 项目结构

```
desktop-pet/
├── src/
│   ├── main.js          # 主进程：窗口/动画/拖动/菜单/IPC/聊天转发
│   ├── ai.js            # AI：配置加密存取 + OpenRouter 流式请求
│   └── preload/         # contextBridge 暴露的受限 IPC 接口
│       ├── pet-preload.js
│       ├── chat-preload.js
│       └── settings-preload.js
├── renderer/
│   ├── index.html       # 桌宠本体（逐帧动画 + 透明检测 + 拖动/穿透）
│   ├── chat.html        # 聊天窗口（iMessage 风格，流式渲染）
│   └── settings.html    # AI 设置窗口
├── assets/
│   └── gardevoir/
│       ├── pet.json     # 桌宠元数据
│       └── frames/      # 各动作的逐帧 PNG（walk / scratch 等）
├── scripts/
│   └── claude-pet-hook.sh   # Claude Code 状态联动的 hook 脚本
├── docs/
│   └── CLAUDE-CODE-HOOKS.md # 桌宠 ↔ Claude Code 状态联动说明
└── package.json
```

---

## 🎨 自定义你的桌宠

动画在 [`renderer/index.html`](renderer/index.html) 的 `ANIMS` 配置中定义，例如（路径相对于 `renderer/`，故以 `../assets/` 开头）：

```js
const ANIMS = {
  scratch: { base: '../assets/gardevoir/frames/scratch/', count: 6, fps: 6 }, // 待机
  walk:    { base: '../assets/gardevoir/frames/walk/',    count: 8, fps: 8 }, // 行走
};
```

想换成别的角色：把对应动作的逐帧图片放进 `assets/<你的角色>/frames/<动作>/`（命名为 `01.png`、`02.png`…），再更新 `ANIMS` 的路径、帧数与帧率即可。`assets/gardevoir/frames/` 下还预留了 `cheer`、`roll`、`wave`、`expressions` 等额外帧，可按同样方式接入。

---

## 📄 许可证

[MIT](LICENSE) © 2026

> Gardevoir 及相关形象版权归任天堂 / Game Freak / The Pokémon Company 所有，本项目仅供学习与个人娱乐使用。

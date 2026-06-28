# 桌宠 ↔ Claude Code 状态联动

让桌宠在你用 Claude Code 写代码时，头顶自动显示工作状态。

## 怎么跑起来

1. 启动桌宠：`npm start`（必须开着，关掉就只是收不到状态，不影响 Claude Code）。
2. 在 VS Code 里正常用 Claude Code 写代码即可，桌宠会自动感知。

## 三种状态

| 你在做什么 | Claude Code 事件 | 桌宠表现 |
| --- | --- | --- |
| 刚发出任务、Claude 开始干活 | `UserPromptSubmit` | 💻 工作中…（蓝色气泡，站定不乱走） |
| Claude 等你确认 / 授权 / 输入 | `Notification` | 👀 等你操作（黄色气泡） |
| 工具执行完、继续干活 | `PostToolUse` | 回到 💻 工作中… |
| Claude 回答完、轮到你 | `Stop` | 🎉 搞定了！+ `cheer` 庆祝动画，几秒后恢复待机 |

## 原理

```
Claude Code (hooks)  --curl-->  桌宠本地服务 127.0.0.1:51766  --IPC-->  气泡 / 动画
```

- 主进程 `src/main.js` 里起了一个**只监听本机回环地址**的小 HTTP 服务（`startStatusServer`），
  外部网络访问不到，只接收 `POST /status`，body 形如 `{"state":"working"}`。
- `scripts/claude-pet-hook.sh` 是被 hooks 调用的脚本：用 `curl` 把状态 POST 给上面的服务。
  - `--noproxy '*'`：绕过系统 / Claude Code 的 HTTP 代理，直连本机。
  - `-m 1` + 永远 `exit 0`：连不上也最多等 1 秒，绝不拖累 Claude Code。
- hooks 配置写在 **全局** `~/.claude/settings.json` 的 `hooks` 字段里，对所有项目生效。

## 想改的话

- **换端口**：改 `src/main.js` 顶部的 `STATUS_PORT`（或设环境变量 `PET_STATUS_PORT`），
  脚本会自动读同名环境变量；两边保持一致即可。
- **只在某个项目生效**：把 `~/.claude/settings.json` 里的 `hooks` 块挪到该项目的
  `.claude/settings.json`（项目级会覆盖/合并全局）。
- **临时关闭联动**：删掉 / 注释 `~/.claude/settings.json` 里的 `hooks` 块即可。
- **手动测一下**：桌宠开着时执行
  `./scripts/claude-pet-hook.sh done`（或 working / waiting），看看头顶气泡有没有变化。

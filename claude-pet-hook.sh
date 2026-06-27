#!/bin/sh
# 把 Claude Code 的工作状态推给桌宠（Electron 里的本地状态服务）。
#
# 用法：claude-pet-hook.sh <state>
#   state = working | waiting | done | idle
#
# 设计要点：
#   - 永远 exit 0：桌宠没开 / 端口没通 都不能拖累 Claude Code。
#   - --noproxy '*'：绕过系统/Claude Code 的 HTTP 代理，直连本机回环地址。
#   - -m 1：最多等 1 秒，连不上就算了。

STATE="${1:-idle}"
PORT="${PET_STATUS_PORT:-51766}"

curl -s -m 1 --noproxy '*' \
  -X POST "http://127.0.0.1:${PORT}/status" \
  -H 'Content-Type: application/json' \
  -d "{\"state\":\"${STATE}\"}" >/dev/null 2>&1

exit 0

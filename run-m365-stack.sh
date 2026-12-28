#!/usr/bin/env bash
# Start the M365 Copilot proxy (4143) and the copilot-api translator (4141)
# with the Claude Code / Codex env from docs/setup.md.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="${M365_LOG_DIR:-$HOME/.local/state/m365-proxy}"
mkdir -p "$LOG_DIR"

export M365_ENABLE_INTERACTIVE_APPROVAL=1
export CHROMIUM_PATH="${CHROMIUM_PATH:-/usr/bin/google-chrome}"
export M365_HARNESS_PROMPT=lean
export M365_AVOID_THROTTLING=1
export M365_DEBUG=1
export M365_TRANSPORT=streamhub
export M365_FORCE_AGENT=0
export M365_FRAMING_VARIANT=relay_batch
export M365_NO_CODE_INTERPRETER=1
export M365_NO_IMAGE_GEN=1

node "$REPO/packages/proxy/bin/m365-proxy.mjs" 4143 >"$LOG_DIR/proxy.log" 2>&1 &
PROXY_PID=$!

for _ in $(seq 1 60); do
  curl -sf http://127.0.0.1:4143/health >/dev/null && break
  sleep 1
done

npx -y @jeffreycao/copilot-api@latest start --port 4141 >"$LOG_DIR/copilot-api.log" 2>&1 &
API_PID=$!

trap 'kill "$PROXY_PID" "$API_PID" 2>/dev/null' EXIT INT TERM
echo "proxy pid $PROXY_PID on 4143, copilot-api pid $API_PID on 4141"
echo "logs: $LOG_DIR"
wait

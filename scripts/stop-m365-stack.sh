#!/usr/bin/env bash
# stop-m365-stack.sh - Stop all m365-copilot-proxy stack services

set -uo pipefail

log() {
  local level="$1"; shift
  local ts
  ts=$(date '+%Y-%m-%d %H:%M:%S')
  echo "[$ts] [$level] $*"
}

info()  { log "INFO"  "$*"; }
warn()  { log "WARN"  "$*"; }

info "Stopping m365-copilot-proxy stack..."

# Stop in reverse order
for pattern in "throttle-queue.js" "copilot-api start" "m365-proxy.mjs"; do
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    info "Stopping $pattern..."
    pkill -f "$pattern" 2>/dev/null || true
    sleep 2
    if pgrep -f "$pattern" >/dev/null 2>&1; then
      warn "$pattern did not stop gracefully, sending SIGKILL"
      pkill -9 -f "$pattern" 2>/dev/null || true
      sleep 1
    fi
  else
    info "$pattern is not running"
  fi
done

info "Stack stopped."

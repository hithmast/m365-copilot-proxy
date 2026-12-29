#!/usr/bin/env bash
# =============================================================================
# start-m365-stack.sh - Unified startup for m365-copilot-proxy + copilot-api +
# throttle-queue with auto-retry for M365 throttling
#
# Start order:
#   1. m365-proxy        (port 4143) - M365 Copilot OpenAI-compatible proxy
#   2. copilot-api       (port 4141) - Anthropic API translator
#   3. throttle-queue    (port 4144) - Auto-retry queue for throttled requests
#
# Claude Code should point to: ANTHROPIC_BASE_URL=http://localhost:4144
# =============================================================================

set -uo pipefail

cd /home/osiris/m365-copilot-proxy

# ---- Configuration ----
PROXY_PORT="${M365_PROXY_PORT:-4143}"
COPILOT_API_PORT="${COPILOT_API_PORT:-4141}"
QUEUE_PORT="${M365_QUEUE_PORT:-4144}"

PROXY_URL="http://127.0.0.1:${PROXY_PORT}"
COPILOT_API_URL="http://127.0.0.1:${COPILOT_API_PORT}"
QUEUE_URL="http://127.0.0.1:${QUEUE_PORT}"

PROXY_CMD="m365-proxy ${PROXY_PORT}"
COPILOT_API_CMD="/home/osiris/.npm/_npx/f938ad9b3827e216/node_modules/.bin/copilot-api start --port ${COPILOT_API_PORT}"

LOG_DIR="/tmp/m365-stack"
mkdir -p "$LOG_DIR"

# ---- Logging ----
log() {
  local level="$1"; shift
  local ts
  ts=$(date '+%Y-%m-%d %H:%M:%S')
  echo "[$ts] [$level] $*" | tee -a "${LOG_DIR}/stack.log"
}

info()  { log "INFO"  "$*"; }
warn()  { log "WARN"  "$*"; }
error() { log "ERROR" "$*"; }

# ---- URL check ----
check_url() {
  local url="$1"
  local timeout="${2:-10}"
  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time "$timeout" "$url" 2>/dev/null) || echo "000"
  echo "$code"
}

# ---- Process management ----
is_running() {
  local pattern="$1"
  pgrep -f "$pattern" >/dev/null 2>&1
}

start_process() {
  local name="$1"
  local cmd="$2"
  local log_file="${3:-${LOG_DIR}/${name}.log}"

  if is_running "$name"; then
    info "$name is already running"
    return 0
  fi

  info "Starting $name: $cmd"
  eval "$cmd" > "$log_file" 2>&1 &
  local pid=$!
  echo "$pid"
}

wait_for_url() {
  local url="$1"
  local name="$2"
  local max_wait="${3:-60}"
  local waited=0

  info "Waiting for $name at $url (up to ${max_wait}s)..."
  while [[ $waited -lt $max_wait ]]; do
    local code
    code=$(check_url "$url" 5)
    if [[ "$code" == "200" ]]; then
      info "$name is ready (HTTP 200)"
      return 0
    fi
    sleep 2
    waited=$((waited + 2))
  done

  error "$name did not become ready after ${max_wait}s (last HTTP: $code)"
  return 1
}

# ---- Step 1: Start m365-proxy ----
info "=============================================="
info " Starting m365-copilot-proxy stack"
info "=============================================="
info ""

info "Step 1/3: Starting m365-proxy on port ${PROXY_PORT}..."
M365_ENABLE_INTERACTIVE_APPROVAL=1 \
M365_HARNESS_PROMPT=lean \
M365_AVOID_THROTTLING=1 \
M365_DEBUG=1 \
M365_TRANSPORT=streamhub \
M365_NO_CODE_INTERPRETER=1 \
start_process "m365-proxy" "$PROXY_CMD" "${LOG_DIR}/m365-proxy.log"

wait_for_url "${PROXY_URL}/v1/models" "m365-proxy" 30 || {
  error "m365-proxy failed to start. Check ${LOG_DIR}/m365-proxy.log"
  exit 1
}

# ---- Step 2: Start copilot-api ----
info ""
info "Step 2/3: Starting copilot-api on port ${COPILOT_API_PORT}..."
start_process "copilot-api" "$COPILOT_API_CMD" "${LOG_DIR}/copilot-api.log"

wait_for_url "${COPILOT_API_URL}/v1/models" "copilot-api" 30 || {
  error "copilot-api failed to start. Check ${LOG_DIR}/copilot-api.log"
  exit 1
}

# ---- Step 3: Start throttle-queue ----
info ""
info "Step 3/3: Starting throttle-queue on port ${QUEUE_PORT}..."
M365_QUEUE_PORT=${QUEUE_PORT} \
M365_UPSTREAM_URL=${COPILOT_API_URL} \
M365_PROXY_URL=${PROXY_URL} \
M365_QUEUE_MAX_SIZE=500 \
M365_QUEUE_TTL_MS=21600000 \
M365_QUEUE_POLL_MS=15000 \
M365_QUEUE_REPLAY_DELAY_MS=2000 \
M365_QUEUE_LOG_LEVEL=INFO \
start_process "throttle-queue" "node scripts/throttle-queue.js" "${LOG_DIR}/throttle-queue.log"

wait_for_url "${QUEUE_URL}/queue/status" "throttle-queue" 30 || {
  error "throttle-queue failed to start. Check ${LOG_DIR}/throttle-queue.log"
  exit 1
}

# ---- Summary ----
info ""
info "=============================================="
info " Stack started successfully"
info "=============================================="
info "  m365-proxy:       ${PROXY_URL}          (OpenAI-compatible)"
info "  copilot-api:      ${COPILOT_API_URL}   (Anthropic Messages API)"
info "  throttle-queue:   ${QUEUE_URL}          (auto-retry queue)"
info ""
info " Claude Code configuration:"
info "   export ANTHROPIC_BASE_URL=${QUEUE_URL}"
info "   export ANTHROPIC_API_KEY=dummy"
info ""
info " Logs: ${LOG_DIR}/"
info "=============================================="

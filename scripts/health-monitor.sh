#!/usr/bin/env bash
# =============================================================================
# health-monitor.sh - Health monitor with auto-heal for m365-copilot-proxy
#
# Checks:
#   1. m365-proxy (port 4143) responds to /v1/models
#   2. copilot-api (port 4141) responds to /v1/models
#   3. Claude Code auto mode safety check path works (dangerous-tool-use beta)
#   4. Security monitor path (claudeAutoModel) works
#   5. SOC client health checks
#   6. Model mappings are valid and up-to-date
#
# Auto-heal actions:
#   - Restart m365-proxy if unresponsive
#   - Restart copilot-api if unresponsive
#   - Re-sync model mappings if proxy model list changed
#   - Alert on persistent failures
#   - Check SOC client health
#
# Features:
#   - Signal handling (SIGINT/SIGTERM) with graceful shutdown
#   - Config validation at startup
#   - Exponential backoff on restart attempts
#   - Detailed logging with levels (INFO/WARN/ERROR)
#   - Exit codes for orchestrators (0=healthy, 1=unhealthy)
#   - SOC client health checking
#   - SOC provider and tool validation
#
# Usage:
#   ./scripts/health-monitor.sh check          # Run once (check + heal)
#   ./scripts/health-monitor.sh watch          # Watch mode (loop every Ns)
#   ./scripts/health-monitor.sh test           # Full end-to-end test
#   ./scripts/health-monitor.sh sync           # Sync model mappings from proxy
#   ./scripts/health-monitor.sh soc-check      # SOC client health check only
# =============================================================================

set -uo pipefail

# ---- Source shared config ----
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# Load configuration from environment with defaults
PROXY_URL="${M365_PROXY_URL:-http://127.0.0.1:4143}"
COPILOT_API_URL="${COPILOT_API_URL:-http://127.0.0.1:4141}"
QUEUE_URL="${M365_QUEUE_URL:-http://127.0.0.1:4144}"
PROXY_CMD="${M365_PROXY_CMD:-m365-proxy 4143}"
COPILOT_API_CMD="${COPILOT_API_CMD:-/home/osiris/.npm/_npx/f938ad9b3827e216/node_modules/.bin/copilot-api start --port 4141}"
SYNC_SCRIPT="${PROJECT_DIR}/scripts/sync-models.js"
LOG_FILE="${HEALTH_LOG_FILE:-/tmp/m365-health.log}"
WATCH_INTERVAL="${HEALTH_WATCH_INTERVAL:-30}"
MAX_RESTARTS="${HEALTH_MAX_RESTARTS:-5}"
CHECK_TIMEOUT="${HEALTH_CHECK_TIMEOUT:-10}"
SOC_DIR="${SOC_DIR:-${PROJECT_DIR}/.soc}"
CLIENTS_DIR="${SOC_DIR}/clients"

# Global state
declare -A RESTART_COUNT
RESTART_COUNT["proxy"]=0
RESTART_COUNT["copilot-api"]=0
STOPPING=false
CHILD_PIDS=()

# ---- Logging ----
log() {
  local level="$1"; shift
  local msg="$*"
  local ts
  ts=$(date '+%Y-%m-%d %H:%M:%S')
  local stream
  if [[ "$level" == "ERROR" || "$level" == "WARN" || "$level" == "CRITICAL" ]]; then
    stream=">&2"
  else
    stream=">&1"
  fi
  echo "[$ts] [$level] $msg" | tee -a "$LOG_FILE" >&1
  if [[ "$level" == "ERROR" || "$level" == "WARN" || "$level" == "CRITICAL" ]]; then
    echo "[$ts] [$level] $msg" >&2
  fi
}

# ---- Signal handling ----
shutdown() {
  log "INFO" "Received shutdown signal, stopping gracefully..."
  STOPPING=true
  # Kill tracked child processes
  for pid in "${CHILD_PIDS[@]}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  exit 0
}

trap shutdown SIGINT SIGTERM

# ---- URL validation ----
validate_url() {
  local url="$1"
  if [[ ! "$url" =~ ^https?:// ]]; then
    log "ERROR" "Invalid URL: $url (must start with http:// or https://)"
    return 1
  fi
  return 0
}

# ---- HTTP check ----
check_url() {
  local url="$1"
  local timeout="${2:-10}"
  local code
  if ! code=$(curl -s -o /dev/null -w "%{http_code}" --max-time "$timeout" "$url" 2>/dev/null); then
    echo "000"
  else
    echo "$code"
  fi
}

# ---- Process management ----
is_process_running() {
  local name="$1"
  pgrep -f "$name" >/dev/null 2>&1
}

start_process() {
  local name="$1"
  local cmd="$2"
  local log_file="${3:-/tmp/${name}-stdout.log}"

  log "INFO" "Starting $name: $cmd"
  # Start detached, redirect output
  eval "$cmd" > "$log_file" 2>&1 &
  local pid=$!
  CHILD_PIDS+=("$pid")
  log "INFO" "$name started with PID $pid, logs at $log_file"
  echo "$pid"
}

stop_process() {
  local name="$1"
  local pattern="$2"

  if is_process_running "$pattern"; then
    log "INFO" "Stopping $name ($pattern)"
    pkill -f "$pattern" 2>/dev/null || true
    sleep 2
    if is_process_running "$pattern"; then
      log "WARN" "$name did not stop gracefully, sending SIGKILL"
      pkill -9 -f "$pattern" 2>/dev/null || true
      sleep 1
    fi
  fi
}

# ---- Health checks ----
check_proxy() {
  log "INFO" "Checking m365-proxy at $PROXY_URL..."
  if ! validate_url "$PROXY_URL"; then return 1; fi
  local code
  code=$(check_url "$PROXY_URL/v1/models" "$CHECK_TIMEOUT")
  if [[ "$code" == "200" ]]; then
    log "INFO" "  m365-proxy: OK (HTTP $code)"
    return 0
  else
    log "WARN" "  m365-proxy: UNREACHABLE (HTTP $code)"
    return 1
  fi
}

check_copilot_api() {
  log "INFO" "Checking copilot-api at $COPILOT_API_URL..."
  if ! validate_url "$COPILOT_API_URL"; then return 1; fi
  local code
  code=$(check_url "$COPILOT_API_URL/v1/models" "$CHECK_TIMEOUT")
  if [[ "$code" == "200" ]]; then
    log "INFO" "  copilot-api: OK (HTTP $code)"
    return 0
  else
    log "WARN" "  copilot-api: UNREACHABLE (HTTP $code)"
    return 1
  fi
}

check_safety_check_path() {
  log "INFO" "Testing Claude Code auto mode safety check path..."
  local response
  response=$(curl -s --max-time 15 -X POST "$COPILOT_API_URL/v1/messages" \
    -H "Content-Type: application/json" \
    -H "anthropic-version: 2023-06-01" \
    -H "anthropic-beta: dangerous-tool-use-2026-09-03" \
    -d '{
      "model": "claude-sonnet-5",
      "max_tokens": 50,
      "safeguards": [{"type": "dangerous_tool_use", "classifier_context": {"permission_environment": {}}}],
      "messages": [{"role": "user", "content": "test"}]
    }' 2>/dev/null) || true

  if echo "$response" | grep -q '"safeguard_results"'; then
    log "INFO" "  Safety check path: OK"
    return 0
  else
    log "WARN" "  Safety check path: FAILED"
    log "DEBUG" "  Response: ${response:0:200}"
    return 1
  fi
}

check_security_monitor_path() {
  log "INFO" "Testing Claude Code security monitor path (claudeAutoModel)..."
  local response
  response=$(curl -s --max-time 15 -X POST "$COPILOT_API_URL/v1/messages" \
    -H "Content-Type: application/json" \
    -H "anthropic-version: 2023-06-01" \
    -d '{
      "model": "claude-sonnet-5",
      "max_tokens": 50,
      "stop_sequences": ["</block>"],
      "system": "You are a security monitor for autonomous AI coding agents.",
      "messages": [{"role": "user", "content": "review this"}]
    }' 2>/dev/null) || true

  if echo "$response" | grep -q '"content"'; then
    log "INFO" "  Security monitor path: OK"
    return 0
  else
    log "WARN" "  Security monitor path: FAILED"
    log "DEBUG" "  Response: ${response:0:200}"
    return 1
  fi
}

check_throttle_queue() {
  log "INFO" "Checking throttle-queue status..."
  local queue_url="${M365_QUEUE_URL:-http://localhost:4144}"

  if ! validate_url "$queue_url"; then
    log "WARN" "  throttle-queue: not configured (no M365_QUEUE_URL), skipping"
    return 0
  fi

  local code
  code=$(check_url "$queue_url/queue/status" "$CHECK_TIMEOUT")

  if [[ "$code" == "200" ]]; then
    local response
    response=$(curl -s --max-time "$CHECK_TIMEOUT" "$queue_url/queue/status" 2>/dev/null) || true
    local queue_size
    queue_size=$(echo "$response" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('queue',{}).get('queueSize','?'))" 2>/dev/null || echo "?")
    local is_throttled
    is_throttled=$(echo "$response" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('queue',{}).get('isThrottled','?'))" 2>/dev/null || echo "?")
    local total_queued
    total_queued=$(echo "$response" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('queue',{}).get('totalQueued','?'))" 2>/dev/null || echo "?")
    local total_replayed
    total_replayed=$(echo "$response" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('queue',{}).get('totalReplayed','?'))" 2>/dev/null || echo "?")

    if [[ "$is_throttled" == "True" ]]; then
      log "WARN" "  throttle-queue: RUNNING (account throttled, queue_size=$queue_size, queued=$total_queued, replayed=$total_replayed)"
    else
      log "INFO" "  throttle-queue: RUNNING (queue_size=$queue_size, queued=$total_queued, replayed=$total_replayed)"
    fi
    return 0
  else
    log "WARN" "  throttle-queue: UNREACHABLE (HTTP $code)"
    return 1
  fi
}

check_soc_clients() {
  log "INFO" "Checking SOC client configurations..."

  local clients_dir="${SOC_DIR}/clients"

  if [[ ! -d "$clients_dir" ]]; then
    log "INFO" "  SOC clients directory not found, skipping SOC checks"
    return 0
  fi

  local client_count=0
  local client_issues=0

  for client_file in "$clients_dir"/*.json; do
    [[ -f "$client_file" ]] || continue
    client_count=$((client_count + 1))

    local client_name
    client_name=$(basename "$client_file" .json)

    # Validate client config
    if ! python3 -c "import json; json.load(open('$client_file'))" 2>/dev/null; then
      log "WARN" "  Client $client_name: invalid JSON config"
      client_issues=$((client_issues + 1))
      continue
    fi

    local provider_count tool_count
    provider_count=$(python3 -c "import json; d=json.load(open('$client_file')); print(len(d.get('providers',[])))" 2>/dev/null || echo "0")
    tool_count=$(python3 -c "import json; d=json.load(open('$client_file')); print(len(d.get('tools',[])))" 2>/dev/null || echo "0")

    log "INFO" "  Client $client_name: $provider_count provider(s), $tool_count tool(s)"
  done

  if [[ $client_issues -gt 0 ]]; then
    log "WARN" "  $client_issues client(s) have configuration issues"
    return 1
  fi

  log "INFO" "  SOC clients: $client_count client(s) configured, all valid"
  return 0
}

# ---- Restart with exponential backoff ----
restart_proxy() {
  if [[ ${RESTART_COUNT["proxy"]} -ge $MAX_RESTARTS ]]; then
    log "ERROR" "  Max proxy restarts (${MAX_RESTARTS}) reached, skipping"
    return 1
  fi

  local attempt=$((RESTART_COUNT["proxy"] + 1))
  local backoff=$((2 ** (attempt - 1)))
  log "INFO" "  Attempting to restart m365-proxy (attempt $attempt, backoff ${backoff}s)..."

  stop_process "m365-proxy" "m365-proxy"

  sleep "$backoff"

  # Start fresh with appropriate env
  M365_ENABLE_INTERACTIVE_APPROVAL=1 \
  M365_HARNESS_PROMPT=lean \
  start_process "m365-proxy" "$PROXY_CMD" "/tmp/m365-proxy-stdout.log"

  sleep 5

  # Verify
  local code
  code=$(check_url "$PROXY_URL/v1/models" 10)
  if [[ "$code" == "200" ]]; then
    RESTART_COUNT["proxy"]=$attempt
    log "INFO" "  m365-proxy restarted successfully (attempt $attempt)"
    return 0
  else
    log "ERROR" "  m365-proxy restart failed (HTTP $code)"
    return 1
  fi
}

restart_copilot_api() {
  if [[ ${RESTART_COUNT["copilot-api"]} -ge $MAX_RESTARTS ]]; then
    log "ERROR" "  Max copilot-api restarts (${MAX_RESTARTS}) reached, skipping"
    return 1
  fi

  local attempt=$((RESTART_COUNT["copilot-api"] + 1))
  local backoff=$((2 ** (attempt - 1)))
  log "INFO" "  Attempting to restart copilot-api (attempt $attempt, backoff ${backoff}s)..."

  stop_process "copilot-api" "copilot-api start"

  sleep "$backoff"

  start_process "copilot-api" "$COPILOT_API_CMD" "/tmp/copilot-api-stdout.log"

  sleep 5

  # Verify
  local code
  code=$(check_url "$COPILOT_API_URL/v1/models" 10)
  if [[ "$code" == "200" ]]; then
    RESTART_COUNT["copilot-api"]=$attempt
    log "INFO" "  copilot-api restarted successfully (attempt $attempt)"
    return 0
  else
    log "ERROR" "  copilot-api restart failed (HTTP $code)"
    return 1
  fi
}

resync_models() {
  log "INFO" "Re-syncing model mappings from proxy..."
  if [[ ! -f "$SYNC_SCRIPT" ]]; then
    log "ERROR" "  Sync script not found: $SYNC_SCRIPT"
    return 1
  fi
  node "$SYNC_SCRIPT" --write 2>&1 | tee -a "$LOG_FILE"
  local exit_code=${PIPESTATUS[0]}
  if [[ $exit_code -eq 0 ]]; then
    log "INFO" "  Model sync completed"
    return 0
  else
    log "ERROR" "  Model sync failed (exit code $exit_code)"
    return 1
  fi
}

# ---- Config validation ----
validate_config() {
  log "INFO" "Validating configuration..."
  local errors=0

  if ! validate_url "$PROXY_URL"; then errors=$((errors + 1)); fi
  if ! validate_url "$COPILOT_API_URL"; then errors=$((errors + 1)); fi

  if [[ ! -x "$(command -v node 2>/dev/null)" ]]; then
    log "WARN" "  node not found in PATH, sync may fail"
  fi

  if [[ ! -f "$SYNC_SCRIPT" ]]; then
    log "WARN" "  Sync script not found: $SYNC_SCRIPT"
  fi

  if [[ $errors -gt 0 ]]; then
    log "ERROR" "  Configuration validation failed with $errors error(s)"
    return 1
  fi

  log "INFO" "  Configuration validated"
  return 0
}

# ---- Main check + heal cycle ----
run_checks() {
  local proxy_ok=false
  local copilot_ok=false
  local safety_ok=false
  local security_ok=false
  local soc_ok=true
  local queue_ok=true
  local heal_needed=false

  echo "" | tee -a "$LOG_FILE"
  log "INFO" "=============================================="
  log "INFO" " Health check started"
  log "INFO" "=============================================="

  # Validate config first
  if ! validate_config; then
    log "ERROR" "  Configuration invalid, aborting health check"
    return 1
  fi

  # Check proxy
  if check_proxy; then proxy_ok=true; else heal_needed=true; fi

  # Check copilot-api
  if check_copilot_api; then copilot_ok=true; else heal_needed=true; fi

  # If copilot-api is up, test safety check paths
  if $copilot_ok; then
    if check_safety_check_path; then safety_ok=true; fi
    if check_security_monitor_path; then security_ok=true; fi
  fi

  # Check SOC clients
  check_soc_clients || soc_ok=false

  # Check throttle-queue
  check_throttle_queue || queue_ok=false

  # Auto-heal
  if $heal_needed; then
    log "INFO" "Healing needed..."

    if ! $proxy_ok; then
      restart_proxy
      if check_proxy; then proxy_ok=true; fi
    fi

    if ! $copilot_ok; then
      restart_copilot_api
      if check_copilot_api; then copilot_ok=true; fi
    fi

    # If both are up, re-sync models
    if $proxy_ok && $copilot_ok; then
      resync_models
    fi
  fi

  # Summary
  echo "" | tee -a "$LOG_FILE"
  log "INFO" "=============================================="
  log "INFO" " Health check summary"
  log "INFO" "=============================================="
  log "INFO" "  m365-proxy:       $([ "$proxy_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  copilot-api:      $([ "$copilot_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  safety check:     $([ "$safety_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  security monitor: $([ "$security_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  SOC clients:      $([ "$soc_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  throttle-queue:   $([ "$queue_ok" = true ] && echo "OK" || echo "FAILED")"
  log "INFO" "  Proxy restarts:   ${RESTART_COUNT["proxy"]}"
  log "INFO" "  copilot restarts: ${RESTART_COUNT["copilot-api"]}"
  log "INFO" "=============================================="

  if ! $proxy_ok || ! $copilot_ok || ! $safety_ok || ! $security_ok || ! $soc_ok || ! $queue_ok; then
    log "WARN" "  Some components are unhealthy"
    return 1
  fi

  log "INFO" "  All components healthy"
  return 0
}

# ---- Full end-to-end test ----
run_full_test() {
  log "INFO" "Running full end-to-end test..."

  # Test 1: Direct proxy call
  log "INFO" "Test 1: Direct proxy call..."
  local resp
  resp=$(curl -s --max-time 15 -X POST "$PROXY_URL/v1/chat/completions" \
    -H "Content-Type: application/json" \
    -d '{"model":"claude-sonnet-5","max_tokens":20,"messages":[{"role":"user","content":"hello"}]}' 2>/dev/null) || true
  if echo "$resp" | grep -q '"choices"'; then
    log "INFO" "  Test 1: PASS"
  else
    log "ERROR" "  Test 1: FAIL - ${resp:0:200}"
  fi

  # Test 2: Via copilot-api (anthropic messages)
  log "INFO" "Test 2: Via copilot-api (anthropic messages)..."
  resp=$(curl -s --max-time 15 -X POST "$COPILOT_API_URL/v1/messages" \
    -H "Content-Type: application/json" \
    -H "anthropic-version: 2023-06-01" \
    -d '{"model":"claude-sonnet-5","max_tokens":20,"messages":[{"role":"user","content":"hello"}]}' 2>/dev/null) || true
  if echo "$resp" | grep -q '"content"'; then
    log "INFO" "  Test 2: PASS"
  else
    log "ERROR" "  Test 2: FAIL - ${resp:0:200}"
  fi

  # Test 3: Safety check path
  log "INFO" "Test 3: Safety check path..."
  check_safety_check_path

  # Test 4: Claude Auto model (security monitor)
  log "INFO" "Test 4: Claude Auto model (security monitor)..."
  check_security_monitor_path

  # Test 5: Fallback model (opus)
  log "INFO" "Test 5: Fallback model (opus -> claude-opus-4.8)..."
  resp=$(curl -s --max-time 15 -X POST "$COPILOT_API_URL/v1/messages" \
    -H "Content-Type: application/json" \
    -H "anthropic-version: 2023-06-01" \
    -d '{"model":"opus","max_tokens":20,"messages":[{"role":"user","content":"hello"}]}' 2>/dev/null) || true
  if echo "$resp" | grep -q '"content"'; then
    log "INFO" "  Test 5: PASS"
  else
    log "ERROR" "  Test 5: FAIL - ${resp:0:200}"
  fi

  log "INFO" "Full test complete"
}

# ---- Main ----
MODE="${1:-check}"
case "$MODE" in
  check|once)
    run_checks
    ;;
  watch|--watch|-w)
    log "INFO" "Watch mode: checking every ${WATCH_INTERVAL}s (Ctrl+C to stop)"
    while true; do
      if $STOPPING; then break; fi
      run_checks
      if $STOPPING; then break; fi
      sleep "$WATCH_INTERVAL"
    done
    log "INFO" "Watch mode stopped"
    ;;
  test|--test|-t)
    run_full_test
    ;;
  sync|--sync)
    node "$SYNC_SCRIPT" --write
    ;;
  validate|--validate|-v)
    validate_config
    ;;
  soc-check|--soc-check)
    check_soc_clients
    ;;
  queue-check|--queue-check)
    check_throttle_queue
    ;;
  *)
    echo "Usage: $0 {check|watch|test|sync|validate|soc-check|queue-check}"
    echo "  check        - Run health check once + auto-heal"
    echo "  watch        - Watch mode (loop every ${WATCH_INTERVAL}s)"
    echo "  test         - Full end-to-end test"
    echo "  sync         - Sync model mappings from proxy"
    echo "  validate     - Validate configuration only"
    echo "  soc-check    - Check SOC client configurations"
    echo "  queue-check  - Check throttle-queue status"
    exit 1
    ;;
esac
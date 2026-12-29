#!/usr/bin/env bash
# Start the throttle-queue service
set -e

cd /home/osiris/m365-copilot-proxy

# Kill existing queue
pkill -f "throttle-queue.js" 2>/dev/null || true
sleep 1

# Start queue with appropriate env
M365_QUEUE_PORT=4144 \
M365_UPSTREAM_URL=http://localhost:4141 \
M365_PROXY_URL=http://localhost:4143 \
M365_QUEUE_MAX_SIZE=500 \
M365_QUEUE_TTL_MS=21600000 \
M365_QUEUE_POLL_MS=15000 \
M365_QUEUE_REPLAY_DELAY_MS=2000 \
M365_QUEUE_LOG_LEVEL=INFO \
nohup node scripts/throttle-queue.js > /tmp/throttle-queue-stdout.log 2>&1 &

echo "throttle-queue started with PID $!"
sleep 2

# Verify
if curl -s -o /dev/null -w "%{http_code}" http://localhost:4144/queue/status 2>/dev/null | grep -q "200"; then
  echo "throttle-queue is running on port 4144"
  curl -s http://localhost:4144/queue/status 2>/dev/null | python3 -m json.tool 2>/dev/null || curl -s http://localhost:4144/queue/status
else
  echo "WARNING: throttle-queue may not be running yet. Check /tmp/throttle-queue-stdout.log"
  cat /tmp/throttle-queue-stdout.log | tail -20
fi

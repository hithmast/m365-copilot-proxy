#!/usr/bin/env bash
# Restart m365-proxy with the rebuilt binary
set -e

cd /home/osiris/m365-copilot-proxy

# Kill existing proxy
pkill -f "m365-proxy.mjs" 2>/dev/null || true
sleep 2

# Start proxy with appropriate env
M365_ENABLE_INTERACTIVE_APPROVAL=1 \
M365_HARNESS_PROMPT=lean \
M365_AVOID_THROTTLING=1 \
M365_DEBUG=1 \
M365_TRANSPORT=streamhub \
M365_NO_CODE_INTERPRETER=1 \
nohup node packages/proxy/bin/m365-proxy.mjs 4143 > /tmp/m365-proxy-stdout.log 2>&1 &

echo "Proxy started with PID $!"
sleep 3

# Verify
if curl -s -o /dev/null -w "%{http_code}" http://localhost:4143/v1/models 2>/dev/null | grep -q "200"; then
  echo "m365-proxy is running on port 4143"
else
  echo "WARNING: m365-proxy may not be running yet. Check /tmp/m365-proxy-stdout.log"
  cat /tmp/m365-proxy-stdout.log | tail -20
fi

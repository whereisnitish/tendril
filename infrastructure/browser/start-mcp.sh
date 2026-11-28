#!/bin/bash
# Starts the Playwright MCP server with settings passed in by the worker.
set -euo pipefail

# Wait for the X display.
for _ in $(seq 1 50); do
  [ -e /tmp/.X11-unix/X99 ] && break
  sleep 0.1
done

ACCEPT_DOWNLOADS_JSON=false
[ "${ACCEPT_DOWNLOADS}" = "true" ] && ACCEPT_DOWNLOADS_JSON=true
HEADLESS_JSON=false
[ "${HEADLESS}" = "true" ] && HEADLESS_JSON=true

cat > /tmp/playwright-config.json <<EOF
{
  "browser": {
    "launchOptions": {
      "headless": ${HEADLESS_JSON},
      "args": ["--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--disable-features=Translate,MediaRouter"]
    },
    "contextOptions": { "acceptDownloads": ${ACCEPT_DOWNLOADS_JSON} }
  }
}
EOF

ARGS=(
  --port "${MCP_PORT}"
  --host 0.0.0.0
  --allowed-hosts "${MCP_ALLOWED_HOSTS}"
  --browser chromium
  --config /tmp/playwright-config.json
  --viewport-size "${SCREEN_WIDTH}x${SCREEN_HEIGHT}"
  --timeout-action "${TIMEOUT_ACTION_MS}"
  --timeout-navigation "${TIMEOUT_NAVIGATION_MS}"
  --output-dir /tmp/mcp-output
  --block-service-workers
  --image-responses allow
  # One container serves one user's browser. Sharing the context means the
  # browser (pages, logins) survives when a run's MCP connection closes, so a
  # chat can keep using it across messages.
  --shared-browser-context
)

if [ -n "${EGRESS_PROXY}" ]; then
  # All page traffic leaves through the egress proxy, which refuses private
  # destinations. Loopback is bypassed by Chromium by default.
  ARGS+=(--proxy-server "${EGRESS_PROXY}")
fi

if [ "${PERSIST_PROFILE}" = "true" ]; then
  ARGS+=(--user-data-dir /profile)
else
  ARGS+=(--isolated)
fi

exec node /app/cli.js "${ARGS[@]}"

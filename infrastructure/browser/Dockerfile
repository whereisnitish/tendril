# Per-execution browser runtime: Chromium + Playwright MCP (0.0.48) + Xvfb + noVNC.
#
# Based on xtr-dev/mcp-playwright-novnc, pinned by digest (its own base image is
# an unpinned `mcp/playwright:latest`, so we never rebuild from its Dockerfile).
# We replace its process configuration to:
#   - bind VNC servers to localhost only (they have no password),
#   - run a view-only VNC (6080) and a separate interactive VNC (6081, takeover),
#   - start MCP with a host check, timeouts and the egress proxy,
#   - generate the Playwright config at startup (downloads on/off per agent).
FROM ghcr.io/xtr-dev/mcp-playwright-novnc@sha256:e42bfafecd753042a2e67b6c6c034bc8de0426589bd36b2ab0ec69618e2a661e

USER root
COPY --chmod=644 supervisord.conf /etc/supervisor/conf.d/supervisord.conf
COPY --chmod=755 start-mcp.sh /usr/local/bin/start-mcp.sh
COPY --chmod=755 healthcheck.sh /usr/local/bin/healthcheck.sh
RUN rm -f /usr/local/bin/mcp-proxy \
    && mkdir -p /profile /tmp/mcp-output \
    && chown -R pwuser:pwuser /profile /tmp/mcp-output
USER pwuser

ENV MCP_PORT=3080 \
    SCREEN_WIDTH=1280 \
    SCREEN_HEIGHT=800 \
    SCREEN_DEPTH=24 \
    HEADLESS=false \
    EGRESS_PROXY= \
    MCP_ALLOWED_HOSTS=localhost \
    TIMEOUT_ACTION_MS=10000 \
    TIMEOUT_NAVIGATION_MS=30000 \
    ACCEPT_DOWNLOADS=false \
    PERSIST_PROFILE=false

EXPOSE 3080 6080 6081
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=12 CMD /usr/local/bin/healthcheck.sh

#!/bin/bash
# Healthy when the MCP HTTP server answers and the view websockify is listening.
exec 3<>/dev/tcp/127.0.0.1/"${MCP_PORT:-3080}" || exit 1
exec 4<>/dev/tcp/127.0.0.1/6080 || exit 1
exit 0

"""Parse Playwright MCP (0.0.48) tool results into `ToolResult`.

Verified result format (markdown text blocks)::

    ### Result
    Error: page.goto: net::ERR_...
    ### Page state
    - Page URL: https://example.com/
    - Page Title: Example Domain
    - Page Snapshot:
    ```yaml ... ```
    ### Downloads
    - Downloaded file report.csv to /tmp/mcp-output/report.csv

Images arrive as separate `image` content blocks (base64).
"""

from __future__ import annotations

import base64
import re
from typing import Any

from app.browser.base import ToolResult

_URL = re.compile(r"^- Page URL: (\S+)\s*$", re.M)
_TITLE = re.compile(r"^- Page Title: (.*)$", re.M)
_DOWNLOAD = re.compile(r"^- Downloaded file (.+?) to (\S+)\s*$", re.M)
_ERROR = re.compile(r"^Error: (.+)$", re.M)


def parse_call_result(result: Any) -> ToolResult:
    texts: list[str] = []
    images: list[tuple[str, bytes]] = []
    for block in getattr(result, "content", None) or []:
        kind = getattr(block, "type", None)
        if kind == "text":
            texts.append(getattr(block, "text", "") or "")
        elif kind == "image":
            data = getattr(block, "data", "") or ""
            mime = getattr(block, "mime_type", None) or getattr(block, "mimeType", None) or "image/png"
            try:
                images.append((mime, base64.b64decode(data)))
            except (ValueError, TypeError):
                continue
    text = "\n".join(texts)
    is_error = bool(getattr(result, "is_error", False) or getattr(result, "isError", False))
    url = _URL.findall(text)
    title = _TITLE.findall(text)
    error = None
    if is_error:
        match = _ERROR.search(text)
        error = (match.group(1) if match else text.strip())[:1000] or "Tool failed"
    return ToolResult(
        ok=not is_error,
        text=text,
        images=images,
        page_url=url[-1] if url else None,
        page_title=title[-1].strip() if title else None,
        downloads=[(name.strip(), path) for name, path in _DOWNLOAD.findall(text)],
        error=error,
    )

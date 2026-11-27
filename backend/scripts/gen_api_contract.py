"""Generate API_CONTRACT.md from docs/contract_header.md + the app's OpenAPI schema.

    python scripts/gen_api_contract.py
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

os.environ.setdefault("CREDENTIAL_ENCRYPTION_KEYS", "dGVzdHRlc3R0ZXN0dGVzdHRlc3R0ZXN0dGVzdHRlc3Q=")

from app.main import create_app  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def ref_name(schema: dict[str, Any] | None) -> str:
    if not schema:
        return "—"
    if "$ref" in schema:
        return f"`{schema['$ref'].rsplit('/', 1)[-1]}`"
    if schema.get("type") == "array":
        return f"`{ref_name(schema.get('items')).strip('`')}[]`"
    if "anyOf" in schema:
        return " \\| ".join(ref_name(s) for s in schema["anyOf"])
    return f"`{schema.get('type', 'object')}`"


def type_of(prop: dict[str, Any]) -> str:
    if "$ref" in prop:
        return prop["$ref"].rsplit("/", 1)[-1]
    if "anyOf" in prop:
        return " \\| ".join(type_of(p) for p in prop["anyOf"])
    if prop.get("enum"):
        return " \\| ".join(f"`{v}`" for v in prop["enum"])
    if prop.get("type") == "array":
        return f"{type_of(prop.get('items', {}))}[]"
    if "const" in prop:
        return f"`{prop['const']}`"
    return prop.get("type", "any")


def main() -> None:
    spec = create_app().openapi()
    lines = [(ROOT / "docs" / "contract_header.md").read_text(encoding="utf-8").rstrip(), "", "## Endpoint reference (generated)", ""]
    lines.append("Auth: 🔒 = `Authorization: Bearer`, 🏢 = workspace-scoped (`X-Workspace-Id`). Error responses use the envelope above.")
    by_tag: dict[str, list[tuple[str, str, dict[str, Any]]]] = {}
    for path, methods in spec["paths"].items():
        for method, op in methods.items():
            by_tag.setdefault((op.get("tags") or ["other"])[0], []).append((method.upper(), path, op))
    for tag in sorted(by_tag):
        lines += ["", f"### {tag}", "", "| Method | Path | Auth | Request | Success | Description |", "| --- | --- | --- | --- | --- | --- |"]
        for method, path, op in by_tag[tag]:
            params = op.get("parameters", [])
            secured = bool(op.get("security"))
            scoped = any(p.get("name") == "X-Workspace-Id" for p in params)
            auth = ("🔒" if secured else "public") + (" 🏢" if scoped else "")
            query = [p["name"] for p in params if p.get("in") == "query"]
            headers = [p["name"] for p in params if p.get("in") == "header" and p["name"] != "X-Workspace-Id"]
            body = op.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema")
            request = ref_name(body) if body else "—"
            if query:
                request += f"<br>query: {', '.join(query)}"
            if headers:
                request += f"<br>headers: {', '.join(headers)}"
            ok = next((c for c in op.get("responses", {}) if c.startswith("2")), "200")
            resp = op["responses"].get(ok, {}).get("content", {}).get("application/json", {}).get("schema")
            desc = (op.get("description") or op.get("summary") or "").strip().split("\n")[0]
            lines.append(f"| {method} | `{path}` | {auth} | {request} | {ok} {ref_name(resp) if resp else ''} | {desc} |")

    lines += ["", "## Schemas (generated)", ""]
    for name, schema in sorted(spec.get("components", {}).get("schemas", {}).items()):
        if name in ("HTTPValidationError", "ValidationError") or not schema.get("properties"):
            continue
        required = set(schema.get("required", []))
        lines += [f"#### {name}", "", "| Field | Type | Required |", "| --- | --- | :-: |"]
        for field, prop in schema["properties"].items():
            lines.append(f"| `{field}` | {type_of(prop)} | {'✓' if field in required else ''} |")
        lines.append("")
    (ROOT / "API_CONTRACT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote API_CONTRACT.md ({sum(len(v) for v in by_tag.values())} operations)")


if __name__ == "__main__":
    main()

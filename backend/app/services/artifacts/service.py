"""Artifact retrieval (workspace-checked), signed URLs and output exports."""

from __future__ import annotations

import csv
import io
import json
import re
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import Action
from app.core.security import create_scoped_token, decode_token, now_utc
from app.db.models import ExecutionArtifact
from app.services.context import WorkspaceContext
from app.services.executions.service import get_execution

#: Served inline from signed URLs; everything else is forced to download.
#: SVG is excluded on purpose (it can carry script).
INLINE_TYPES = re.compile(r"^(image/(png|jpeg|gif|webp)|text/plain)$")


def safe_filename(name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", name.replace("\\", "/").split("/")[-1]).strip("._")
    return base[:150] or "file"


def disposition(name: str, inline: bool = False) -> str:
    return f'{"inline" if inline else "attachment"}; filename="{safe_filename(name)}"'


async def get_artifact(db: AsyncSession, ctx: WorkspaceContext, artifact_id: uuid.UUID) -> ExecutionArtifact:
    ctx.require(Action.VIEW)
    artifact = await db.scalar(select(ExecutionArtifact).where(ExecutionArtifact.id == artifact_id, ExecutionArtifact.workspace_id == ctx.workspace_id))
    if artifact is None:
        raise NotFoundError("Artifact not found")
    return artifact


def signed_url(ctx: WorkspaceContext, artifact: ExecutionArtifact) -> tuple[str, Any]:
    settings = get_settings()
    ttl = settings.artifact_url_ttl_seconds
    token = create_scoped_token(str(ctx.user_id), "artifact", ttl, {"aid": str(artifact.id), "ws": str(artifact.workspace_id)})
    return f"{settings.api_v1_prefix}/artifacts/content/{artifact.id}?token={token}", now_utc() + timedelta(seconds=ttl)


async def artifact_from_token(db: AsyncSession, artifact_id: uuid.UUID, token: str) -> ExecutionArtifact:
    """Resolve a signed-URL request. The token is bound to one artifact in one workspace."""
    payload = decode_token(token, "artifact")
    if payload.get("aid") != str(artifact_id):
        raise AuthenticationError("Token does not match this artifact", code="invalid_token")
    try:
        workspace_id = uuid.UUID(str(payload.get("ws")))
    except ValueError as exc:
        raise AuthenticationError("Invalid token", code="invalid_token") from exc
    artifact = await db.scalar(select(ExecutionArtifact).where(ExecutionArtifact.id == artifact_id, ExecutionArtifact.workspace_id == workspace_id))
    if artifact is None:
        raise NotFoundError("Artifact not found")
    return artifact


def _rows_to_csv(rows: list[dict[str, Any]]) -> str:
    fields: list[str] = []
    for row in rows:
        for key in row:
            if key not in fields:
                fields.append(key)
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fields)
    writer.writeheader()
    for row in rows:
        writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v for k, v in row.items()})
    return buf.getvalue()


def _tabular(data: Any) -> list[dict[str, Any]] | None:
    """A list of objects, a single flat object, or an object wrapping one list of objects."""
    if isinstance(data, list) and data and all(isinstance(r, dict) for r in data):
        return data
    if isinstance(data, dict):
        lists = [v for v in data.values() if isinstance(v, list) and v and all(isinstance(r, dict) for r in v)]
        if len(lists) == 1:
            return lists[0]
        if data and all(not isinstance(v, (dict, list)) for v in data.values()):
            return [data]
    return None


async def export_execution(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID, fmt: str) -> tuple[bytes, str, str]:
    """Returns (body, content_type, filename)."""
    execution = await get_execution(db, ctx, execution_id)
    output = execution.output
    if not output:
        raise ConflictError("This execution has no output to export", code="no_output")
    data = output.get("data")
    content = output.get("content") or ""
    stem = f"execution-{str(execution.id)[:8]}"

    if fmt == "json":
        if data is None:
            try:
                data = json.loads(content)
            except (json.JSONDecodeError, TypeError):
                data = {"output": content}
        return json.dumps(data, ensure_ascii=False, indent=2).encode(), "application/json", f"{stem}.json"

    if fmt == "csv":
        if output.get("format") == "csv" and content:
            return content.encode(), "text/csv", f"{stem}.csv"
        if data is None:
            try:
                data = json.loads(content)
            except (json.JSONDecodeError, TypeError):
                data = None
        rows = _tabular(data)
        if rows is None:
            raise ValidationFailedError("This output isn't tabular, so it can't be exported as CSV", code="not_tabular")
        return _rows_to_csv(rows).encode(), "text/csv", f"{stem}.csv"

    raise ValidationFailedError("format must be json or csv", code="invalid_format")

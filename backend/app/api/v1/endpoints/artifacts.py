from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Query, Response
from fastapi.responses import StreamingResponse

from app.api.deps import DB, Ctx
from app.schemas.common import CamelModel
from app.schemas.executions import ArtifactOut
from app.services.artifacts import service
from app.services.storage import get_storage

router = APIRouter(prefix="/artifacts", tags=["artifacts"])
exports_router = APIRouter(tags=["artifacts"])

# X-Content-Type-Options: nosniff is added to every response by RequestContextMiddleware.
SAFE_HEADERS = {"Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"}


class SignedUrlOut(CamelModel):
    #: Relative to the API host; valid without an Authorization header until `expiresAt`.
    url: str
    expires_at: datetime


def _stream(artifact, inline: bool) -> StreamingResponse:  # noqa: ANN001
    return StreamingResponse(
        get_storage().stream(artifact.storage_key),
        media_type=artifact.content_type,
        headers={**SAFE_HEADERS, "Content-Disposition": service.disposition(artifact.name, inline), "Content-Length": str(artifact.size_bytes)},
    )


@router.get("/content/{artifact_id}", include_in_schema=True)
async def artifact_content(artifact_id: uuid.UUID, db: DB, token: str = Query(..., min_length=20, max_length=2000)) -> StreamingResponse:
    """Signed-URL access (no Authorization header; for <img> tags). Images and plain text render inline."""
    artifact = await service.artifact_from_token(db, artifact_id, token)
    return _stream(artifact, inline=bool(service.INLINE_TYPES.match(artifact.content_type)))


@router.get("/{artifact_id}", response_model=ArtifactOut)
async def get_artifact(artifact_id: uuid.UUID, ctx: Ctx, db: DB) -> ArtifactOut:
    return ArtifactOut.model_validate(await service.get_artifact(db, ctx, artifact_id))


@router.get("/{artifact_id}/download")
async def download_artifact(artifact_id: uuid.UUID, ctx: Ctx, db: DB) -> StreamingResponse:
    return _stream(await service.get_artifact(db, ctx, artifact_id), inline=False)


@router.post("/{artifact_id}/signed-url", response_model=SignedUrlOut)
async def signed_url(artifact_id: uuid.UUID, ctx: Ctx, db: DB) -> SignedUrlOut:
    url, expires = service.signed_url(ctx, await service.get_artifact(db, ctx, artifact_id))
    return SignedUrlOut(url=url, expires_at=expires)


@exports_router.get("/executions/{execution_id}/export")
async def export_execution(execution_id: uuid.UUID, ctx: Ctx, db: DB, format: Literal["json", "csv"] = Query("json")) -> Response:  # noqa: A002
    """Download the execution's final output as JSON or CSV."""
    body, ctype, filename = await service.export_execution(db, ctx, execution_id, format)
    return Response(content=body, media_type=ctype, headers={**SAFE_HEADERS, "Content-Disposition": service.disposition(filename)})

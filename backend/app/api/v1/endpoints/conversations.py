"""Chat with agents. Each message queues a real task execution (see the service docstring)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status

from app.api.deps import DB, Ctx, RedisDep
from app.schemas.common import Page, PageParams
from app.schemas.conversations import (
    ConversationCreate,
    ConversationDetail,
    ConversationOut,
    ConversationUpdate,
    KeptBrowserOut,
    MessageCreate,
    TurnOut,
)
from app.services.browser_sessions import kept
from app.services.conversations import service

router = APIRouter(prefix="/conversations", tags=["conversations"])

IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=128, pattern=r"^[A-Za-z0-9_\-:.]{8,128}$")]


@router.get("", response_model=Page[ConversationOut])
async def list_conversations(ctx: Ctx, db: DB, page: Annotated[PageParams, Depends()]) -> Page[ConversationOut]:
    """The current user's chats in this workspace, most recent first."""
    return await service.list_conversations(db, ctx, page)


@router.post("", response_model=ConversationOut, status_code=status.HTTP_201_CREATED)
async def create_conversation(body: ConversationCreate, ctx: Ctx, db: DB) -> ConversationOut:
    return await service.create_conversation(db, ctx, body)


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> ConversationDetail:
    return await service.get_conversation(db, ctx, conversation_id)


@router.patch("/{conversation_id}", response_model=ConversationOut)
async def update_conversation(conversation_id: uuid.UUID, body: ConversationUpdate, ctx: Ctx, db: DB) -> ConversationOut:
    return await service.update_conversation(db, ctx, conversation_id, body)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> Response:
    await service.delete_conversation(db, ctx, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{conversation_id}/messages", response_model=TurnOut, status_code=status.HTTP_202_ACCEPTED)
async def send_message(
    conversation_id: uuid.UUID, body: MessageCreate, ctx: Ctx, db: DB, redis: RedisDep, response: Response, idempotency_key: IdempotencyKey = None
) -> TurnOut:
    """Send a message to the conversation's agent. The agent's run is queued; follow it on
    `/ws/executions/{turn.execution.id}`. Repeating a request with the same `Idempotency-Key`
    returns the original turn."""
    turn, created = await service.send_message(db, redis, ctx, conversation_id, body, idempotency_key)
    if not created:
        response.status_code = status.HTTP_200_OK
    return turn


# ----------------------------------------------------------------- the chat's kept browser


@router.post("/{conversation_id}/browser/take-control", response_model=KeptBrowserOut)
async def take_control(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> KeptBrowserOut:
    """Control the chat's kept browser between messages (e.g. to sign in). Then open a
    `control` live view for `browser.sessionId`. Sending a message hands it back."""
    session = await kept.take_control(db, ctx, conversation_id)
    return service.kept_browser_out(session, ctx.user_id)  # type: ignore[return-value]


@router.post("/{conversation_id}/browser/hand-back", response_model=KeptBrowserOut)
async def hand_back(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> KeptBrowserOut:
    session = await kept.hand_back(db, ctx, conversation_id)
    return service.kept_browser_out(session, ctx.user_id)  # type: ignore[return-value]


@router.post("/{conversation_id}/browser/keep-alive", response_model=KeptBrowserOut)
async def keep_alive(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> KeptBrowserOut:
    """Push back the idle deadline while the user is actively using the browser."""
    session = await kept.keep_alive(db, ctx, conversation_id)
    return service.kept_browser_out(session, ctx.user_id)  # type: ignore[return-value]


@router.post("/{conversation_id}/browser/close", status_code=status.HTTP_202_ACCEPTED)
async def close_browser(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> Response:
    """Close the chat's kept browser now (also sent when the chat page is closed or reloaded)."""
    await kept.release(db, ctx, conversation_id)
    return Response(status_code=status.HTTP_202_ACCEPTED)

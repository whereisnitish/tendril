"""Test doubles: scripted LLM client and an in-memory browser runtime."""

from __future__ import annotations

import itertools
from collections.abc import Callable
from typing import Any

from app.core.exceptions import ProviderError
from app.services.llm.client import LLMResponse, ResolvedModel, ToolCall

_ids = itertools.count(1)


def tool_call(name: str, **arguments: Any) -> ToolCall:
    return ToolCall(id=f"call_{next(_ids)}", name=name, arguments=arguments)


def reply(content: str | None = None, *calls: ToolCall, input_tokens: int | None = 100, output_tokens: int | None = 20) -> LLMResponse:
    message: dict[str, Any] = {"role": "assistant", "content": content}
    if calls:
        import json

        message["tool_calls"] = [{"id": c.id, "type": "function", "function": {"name": c.name, "arguments": json.dumps(c.arguments)}} for c in calls]
    return LLMResponse(content=content, tool_calls=list(calls), input_tokens=input_tokens, output_tokens=output_tokens, cost_usd=None, finish_reason="tool_calls" if calls else "stop", message=message)


class FakeLLM:
    """Returns scripted responses in order; records every call."""

    def __init__(self, script: list[LLMResponse | Exception | Callable[[list[dict[str, Any]]], LLMResponse]] | None = None) -> None:
        self.script = list(script or [])
        self.calls: list[dict[str, Any]] = []

    async def complete(self, model: ResolvedModel, messages: list[dict[str, Any]], **kwargs: Any) -> LLMResponse:
        self.calls.append({"model": model, "messages": [dict(m) for m in messages], **kwargs})
        if not self.script:
            return reply("ok")
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        if callable(item):
            result = item(messages)
            if hasattr(result, "__await__"):
                result = await result
            return result
        return item


def auth_error() -> ProviderError:
    return ProviderError("The provider rejected the API key", code="provider_auth_failed")

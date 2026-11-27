"""LLM access through LiteLLM, behind a small protocol so tests can inject fakes.

Only provider-reported usage is recorded; cost is LiteLLM's price-table estimate
when available and `None` otherwise (never invented).
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.core.config import get_settings
from app.core.exceptions import ProviderError

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ResolvedModel:
    """Everything needed to call one model with one workspace's credential."""

    provider: str
    model: str
    litellm_model: str
    api_key: str | None = field(repr=False, default=None)
    api_base: str | None = None
    credential_id: str | None = None


@dataclass(slots=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]
    raw_arguments: str = ""


@dataclass(slots=True)
class LLMResponse:
    content: str | None
    tool_calls: list[ToolCall]
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: float | None
    finish_reason: str | None
    #: Assistant message in OpenAI format, to append to the conversation.
    message: dict[str, Any]


class LLMClient(Protocol):
    async def complete(
        self,
        model: ResolvedModel,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        timeout: float | None = None,
    ) -> LLMResponse: ...


TRANSIENT_CODES = {"provider_rate_limited", "provider_unreachable", "provider_timeout", "provider_unavailable"}


def map_provider_error(exc: Exception) -> ProviderError:
    """Translate LiteLLM/provider exceptions into stable error codes (no secrets in messages)."""
    import litellm

    name = type(exc).__name__
    table: list[tuple[type[Exception], str, str]] = [
        (litellm.AuthenticationError, "provider_auth_failed", "The provider rejected the API key"),
        (litellm.PermissionDeniedError, "provider_permission_denied", "The API key doesn't have access to this model"),
        (litellm.NotFoundError, "provider_model_not_found", "The model was not found for this provider"),
        (litellm.RateLimitError, "provider_rate_limited", "The provider rate-limited the request"),
        (litellm.ContextWindowExceededError, "provider_context_exceeded", "The conversation exceeded the model's context window"),
        (litellm.ContentPolicyViolationError, "provider_content_policy", "The provider refused the request (content policy)"),
        (litellm.BadRequestError, "provider_bad_request", "The provider rejected the request"),
        (litellm.Timeout, "provider_timeout", "The provider did not respond in time"),
        (litellm.APIConnectionError, "provider_unreachable", "Could not connect to the provider"),
        (litellm.ServiceUnavailableError, "provider_unavailable", "The provider is temporarily unavailable"),
        (litellm.InternalServerError, "provider_unavailable", "The provider returned a server error"),
    ]
    for cls, code, message in table:
        if isinstance(exc, cls):
            return ProviderError(message, code=code, details={"providerError": name})
    return ProviderError("The LLM call failed", code="provider_error", details={"providerError": name})


class LiteLLMClient:
    def __init__(self, max_retries: int = 3) -> None:
        import litellm

        litellm.drop_params = True  # e.g. temperature on reasoning models
        litellm.suppress_debug_info = True
        litellm.telemetry = False
        litellm.success_callback = []
        litellm.failure_callback = []
        self.max_retries = max_retries

    async def complete(
        self,
        model: ResolvedModel,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        timeout: float | None = None,
    ) -> LLMResponse:
        import litellm

        kwargs: dict[str, Any] = {
            "model": model.litellm_model,
            "messages": messages,
            "timeout": timeout or get_settings().llm_call_timeout_seconds,
            "num_retries": 0,  # retries are handled here with backoff
        }
        if model.api_key:
            kwargs["api_key"] = model.api_key
        if model.api_base:
            kwargs["api_base"] = model.api_base
        if tools:
            kwargs["tools"] = tools
            kwargs["tool_choice"] = "auto"
        if temperature is not None:
            kwargs["temperature"] = temperature
        if max_tokens:
            kwargs["max_tokens"] = max_tokens

        attempt = 0
        while True:
            try:
                response = await litellm.acompletion(**kwargs)
                break
            except Exception as exc:  # noqa: BLE001 - mapped below
                err = map_provider_error(exc)
                attempt += 1
                if err.code not in TRANSIENT_CODES or attempt > self.max_retries:
                    raise err from None
                delay = min(30.0, (2**attempt) + random.uniform(0, 1))
                logger.warning("Transient LLM error (%s); retrying in %.1fs", err.code, delay)
                await asyncio.sleep(delay)
        return self._parse(response)

    @staticmethod
    def _parse(response: Any) -> LLMResponse:
        import litellm

        choice = response.choices[0]
        msg = choice.message
        tool_calls: list[ToolCall] = []
        for tc in getattr(msg, "tool_calls", None) or []:
            raw = tc.function.arguments or "{}"
            try:
                args = json.loads(raw) if isinstance(raw, str) else dict(raw)
            except json.JSONDecodeError:
                args = {"__invalid_json__": raw[:2000]}
            tool_calls.append(ToolCall(id=tc.id, name=tc.function.name, arguments=args if isinstance(args, dict) else {}, raw_arguments=raw if isinstance(raw, str) else json.dumps(raw)))
        usage = getattr(response, "usage", None)
        input_tokens = getattr(usage, "prompt_tokens", None) if usage else None
        output_tokens = getattr(usage, "completion_tokens", None) if usage else None
        try:
            cost = float(litellm.completion_cost(completion_response=response)) or None
        except Exception:  # noqa: BLE001 - unknown pricing → no cost
            cost = None
        assistant: dict[str, Any] = {"role": "assistant", "content": msg.content}
        if tool_calls:
            assistant["tool_calls"] = [
                {"id": t.id, "type": "function", "function": {"name": t.name, "arguments": t.raw_arguments or json.dumps(t.arguments)}} for t in tool_calls
            ]
        return LLMResponse(
            content=msg.content,
            tool_calls=tool_calls,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_usd=cost,
            finish_reason=getattr(choice, "finish_reason", None),
            message=assistant,
        )


_default_client: LLMClient | None = None


def get_llm_client() -> LLMClient:
    global _default_client
    if _default_client is None:
        _default_client = LiteLLMClient()
    return _default_client


def set_llm_client(client: LLMClient | None) -> None:
    """Override the process-wide client (tests)."""
    global _default_client
    _default_client = client

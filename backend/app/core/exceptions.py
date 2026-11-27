"""Application errors and the uniform error envelope.

Every error response has the shape::

    {"error": {"code": "not_found", "message": "Agent not found", "details": null},
     "requestId": "..."}
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import request_id_var

logger = logging.getLogger(__name__)


class AppError(Exception):
    status_code: int = status.HTTP_400_BAD_REQUEST
    code: str = "bad_request"

    def __init__(self, message: str | None = None, *, code: str | None = None, details: Any = None, status_code: int | None = None):
        super().__init__(message or self.__class__.__doc__ or self.code)
        self.message = message or (self.__class__.__doc__ or self.code).strip()
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code
        self.details = details


class NotFoundError(AppError):
    """Resource not found."""

    status_code = status.HTTP_404_NOT_FOUND
    code = "not_found"


class ConflictError(AppError):
    """Resource conflict."""

    status_code = status.HTTP_409_CONFLICT
    code = "conflict"


class AuthenticationError(AppError):
    """Authentication required."""

    status_code = status.HTTP_401_UNAUTHORIZED
    code = "unauthenticated"


class PermissionDeniedError(AppError):
    """You don't have permission to perform this action."""

    status_code = status.HTTP_403_FORBIDDEN
    code = "forbidden"


class ValidationFailedError(AppError):
    """Validation failed."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    code = "validation_error"


class InvalidStateTransitionError(AppError):
    """This action isn't allowed in the current state."""

    status_code = status.HTTP_409_CONFLICT
    code = "invalid_state_transition"


class RateLimitedError(AppError):
    """Too many requests."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    code = "rate_limited"


class ProviderError(AppError):
    """The LLM provider returned an error."""

    status_code = status.HTTP_502_BAD_GATEWAY
    code = "provider_error"


class UnsafeUrlError(AppError):
    """This URL is not allowed."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    code = "unsafe_url"


def _envelope(code: str, message: str, details: Any = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details}, "requestId": request_id_var.get()}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        headers = {"Retry-After": str(exc.details.get("retryAfter"))} if isinstance(exc, RateLimitedError) and isinstance(exc.details, dict) else None
        return JSONResponse(_envelope(exc.code, exc.message, exc.details), status_code=exc.status_code, headers=headers)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = [{"loc": list(e.get("loc", [])), "message": e.get("msg"), "type": e.get("type")} for e in exc.errors()]
        return JSONResponse(_envelope("validation_error", "Request validation failed", details), status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = {404: "not_found", 405: "method_not_allowed", 401: "unauthenticated", 403: "forbidden", 413: "payload_too_large"}.get(exc.status_code, "http_error")
        return JSONResponse(_envelope(code, str(exc.detail)), status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error: %s", type(exc).__name__)
        return JSONResponse(_envelope("internal_error", "An unexpected error occurred"), status_code=500)

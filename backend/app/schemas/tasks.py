from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.net_safety import check_url_syntax
from app.db.enums import OutputFormat, TaskPriority, TaskStatus
from app.schemas.common import CamelModel
from app.schemas.executions import ExecutionOut

_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")


class TaskInputIn(CamelModel):
    key: str
    value: str = Field("", max_length=10_000)

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        if not _KEY.match(v):
            raise ValueError("Input keys must be identifiers (letters, digits, underscore)")
        return v


class TaskInputOut(CamelModel):
    key: str
    value: str


def _validate_target(v: str | None) -> str | None:
    return check_url_syntax(v) if v else None


def _validate_schema(fmt: OutputFormat | None, schema: dict[str, Any] | None) -> None:
    if fmt == OutputFormat.STRUCTURED and not schema:
        raise ValueError("outputSchema is required for the structured output format")
    if schema is not None:
        if not isinstance(schema.get("type"), str):
            raise ValueError("outputSchema must be a JSON Schema object with a 'type'")
        from jsonschema import Draft202012Validator
        from jsonschema.exceptions import SchemaError

        try:
            Draft202012Validator.check_schema(schema)
        except SchemaError as exc:
            raise ValueError(f"outputSchema is not a valid JSON Schema: {exc.message}") from exc


class TaskCreate(CamelModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=2000)
    instructions: str = Field(min_length=1, max_length=20_000)
    target_url: str | None = Field(None, max_length=2048)
    agent_id: uuid.UUID
    inputs: list[TaskInputIn] = Field(default_factory=list, max_length=50)
    priority: TaskPriority = TaskPriority.MEDIUM
    max_retries: int = Field(0, ge=0, le=5)
    timeout_seconds: int = Field(900, ge=30, le=3600)
    output_format: OutputFormat = OutputFormat.TEXT
    output_schema: dict[str, Any] | None = None
    scheduled_at: datetime | None = None
    #: Queue an execution right away (ignored when `scheduledAt` is set).
    run_immediately: bool = False

    @field_validator("target_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return _validate_target(v)

    @model_validator(mode="after")
    def _check(self) -> TaskCreate:
        _validate_schema(self.output_format, self.output_schema)
        keys = [i.key for i in self.inputs]
        if len(keys) != len(set(keys)):
            raise ValueError("Input keys must be unique")
        return self


class TaskUpdate(CamelModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, max_length=2000)
    instructions: str | None = Field(None, min_length=1, max_length=20_000)
    target_url: str | None = Field(None, max_length=2048)
    agent_id: uuid.UUID | None = None
    inputs: list[TaskInputIn] | None = Field(None, max_length=50)
    priority: TaskPriority | None = None
    max_retries: int | None = Field(None, ge=0, le=5)
    timeout_seconds: int | None = Field(None, ge=30, le=3600)
    output_format: OutputFormat | None = None
    output_schema: dict[str, Any] | None = None

    @field_validator("target_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return _validate_target(v)

    @model_validator(mode="after")
    def _check(self) -> TaskUpdate:
        # The "structured needs a schema" rule is checked against the merged task in the service.
        if self.output_schema is not None:
            _validate_schema(None, self.output_schema)
        return self


class ScheduleRequest(CamelModel):
    scheduled_at: datetime


class TaskOut(CamelModel):
    id: uuid.UUID
    name: str
    description: str
    instructions: str
    target_url: str | None
    agent_id: uuid.UUID
    inputs: list[TaskInputOut]
    priority: TaskPriority
    max_retries: int
    timeout_seconds: int
    output_format: OutputFormat
    output_schema: dict[str, Any] | None
    scheduled_at: datetime | None
    status: TaskStatus
    last_execution_id: uuid.UUID | None
    last_execution: ExecutionOut | None = None
    created_by_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class TaskOutput(CamelModel):
    execution_id: uuid.UUID
    format: OutputFormat
    content: str | None
    data: Any = None
    completed_at: datetime | None


class TaskListQuery(CamelModel):
    search: str | None = Field(None, max_length=120)
    status: TaskStatus | None = None
    agent_id: uuid.UUID | None = None
    priority: TaskPriority | None = None
    created_from: datetime | None = None
    created_to: datetime | None = None
    sort: Literal["created_at", "-created_at", "name", "-name", "priority", "-priority", "status", "-status"] = "-created_at"

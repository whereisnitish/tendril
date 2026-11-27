"""Workflow definitions: agent nodes connected by edges, validated as a DAG."""

from __future__ import annotations

import re
import uuid
from collections import defaultdict, deque
from datetime import datetime
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.net_safety import check_url_syntax
from app.db.enums import OutputFormat, WorkflowEdgeKind, WorkflowExecutionStatus, WorkflowStatus
from app.schemas.common import CamelModel
from app.schemas.executions import ExecutionOut

_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
#: Paths a condition may test, relative to the source node's result.
CONDITION_PATH = re.compile(r"^\$\.(status|output)(\.[A-Za-z0-9_\-]+)*$")
#: Input-mapping paths into the run input or upstream node results.
MAPPING_PATH = re.compile(r"^\$\.(input|nodes\.(?P<node>[A-Za-z_][A-Za-z0-9_]*)\.(status|output))(\.[A-Za-z0-9_\-]+)*$")

ConditionOp = Literal["eq", "ne", "gt", "gte", "lt", "lte", "contains", "exists", "not_exists"]


class Condition(CamelModel):
    path: str
    op: ConditionOp
    value: Any = None

    @field_validator("path")
    @classmethod
    def _path(cls, v: str) -> str:
        if not CONDITION_PATH.match(v):
            raise ValueError("condition path must look like $.status or $.output.data.<field>")
        return v


class WorkflowConfig(CamelModel):
    stop_on_failure: bool = True
    max_node_runs: int = Field(20, ge=1, le=50)


class NodeIn(CamelModel):
    key: str
    name: str = Field(min_length=1, max_length=120)
    agent_id: uuid.UUID
    instructions: str = Field(min_length=1, max_length=20_000)
    target_url: str | None = Field(None, max_length=2048)
    input_mapping: dict[str, Any] = Field(default_factory=dict)
    output_format: OutputFormat = OutputFormat.JSON
    output_schema: dict[str, Any] | None = None
    timeout_seconds: int = Field(900, ge=30, le=3600)

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        if not _IDENT.match(v):
            raise ValueError("node keys must be identifiers (letters, digits, underscore)")
        return v

    @field_validator("target_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return check_url_syntax(v) if v else None

    @field_validator("input_mapping")
    @classmethod
    def _mapping(cls, v: dict[str, Any]) -> dict[str, Any]:
        for var, source in v.items():
            if not _IDENT.match(var):
                raise ValueError(f"input mapping variable '{var}' must be an identifier")
            if isinstance(source, str) and source.startswith("$.") and not MAPPING_PATH.match(source):
                raise ValueError(f"input mapping '{var}': unsupported path '{source}'")
        return v

    @model_validator(mode="after")
    def _schema(self) -> NodeIn:
        if self.output_format == OutputFormat.STRUCTURED and not self.output_schema:
            raise ValueError(f"node '{self.key}': outputSchema is required for structured output")
        if self.output_schema is not None:
            from jsonschema import Draft202012Validator
            from jsonschema.exceptions import SchemaError

            try:
                Draft202012Validator.check_schema(self.output_schema)
            except SchemaError as exc:
                raise ValueError(f"node '{self.key}': invalid outputSchema: {exc.message}") from exc
        return self


class EdgeIn(CamelModel):
    source: str
    target: str
    kind: WorkflowEdgeKind = WorkflowEdgeKind.SEQUENTIAL
    condition: Condition | None = None


def validate_graph(nodes: list[NodeIn], edges: list[EdgeIn]) -> None:
    """Unique keys, known endpoints, one entry node, acyclic, coherent conditions and mappings."""
    keys = [n.key for n in nodes]
    if len(keys) != len(set(keys)):
        raise ValueError("node keys must be unique")
    known = set(keys)
    seen_pairs: set[tuple[str, str]] = set()
    incoming: dict[str, int] = defaultdict(int)
    out: dict[str, list[str]] = defaultdict(list)
    for e in edges:
        if e.source not in known or e.target not in known:
            raise ValueError(f"edge {e.source} → {e.target} references an unknown node")
        if e.source == e.target:
            raise ValueError(f"edge {e.source} → {e.target} is a self-loop")
        if (e.source, e.target) in seen_pairs:
            raise ValueError(f"duplicate edge {e.source} → {e.target}")
        seen_pairs.add((e.source, e.target))
        if e.kind == WorkflowEdgeKind.CONDITIONAL and e.condition is None:
            raise ValueError(f"conditional edge {e.source} → {e.target} needs a condition")
        if e.kind != WorkflowEdgeKind.CONDITIONAL and e.condition is not None:
            raise ValueError(f"only conditional edges take a condition ({e.source} → {e.target})")
        incoming[e.target] += 1
        out[e.source].append(e.target)
    entries = [k for k in keys if incoming[k] == 0]
    if len(entries) != 1:
        raise ValueError(f"a workflow needs exactly one entry node (no incoming edges); found {len(entries)}")
    # Kahn's algorithm: every node must be removable, otherwise there is a cycle.
    remaining = dict(incoming)
    queue = deque(entries)
    visited = 0
    while queue:
        k = queue.popleft()
        visited += 1
        for t in out[k]:
            remaining[t] -= 1
            if remaining[t] == 0:
                queue.append(t)
    if visited != len(keys):
        raise ValueError("workflow edges form a cycle; workflows must be acyclic")
    for n in nodes:
        for var, source in n.input_mapping.items():
            if isinstance(source, str) and (m := MAPPING_PATH.match(source)) and m.group("node"):
                if m.group("node") not in known:
                    raise ValueError(f"node '{n.key}' maps '{var}' from unknown node '{m.group('node')}'")
                if m.group("node") == n.key:
                    raise ValueError(f"node '{n.key}' can't map its own output")


class WorkflowCreate(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field("", max_length=2000)
    config: WorkflowConfig = Field(default_factory=WorkflowConfig)
    input_schema: dict[str, Any] | None = None
    nodes: list[NodeIn] = Field(min_length=1, max_length=30)
    edges: list[EdgeIn] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def _graph(self) -> WorkflowCreate:
        validate_graph(self.nodes, self.edges)
        if self.input_schema is not None:
            from jsonschema import Draft202012Validator
            from jsonschema.exceptions import SchemaError

            try:
                Draft202012Validator.check_schema(self.input_schema)
            except SchemaError as exc:
                raise ValueError(f"inputSchema is not a valid JSON Schema: {exc.message}") from exc
        return self


class WorkflowUpdate(CamelModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    description: str | None = Field(None, max_length=2000)
    config: WorkflowConfig | None = None
    input_schema: dict[str, Any] | None = None
    #: Nodes and edges are replaced together (atomically).
    nodes: list[NodeIn] | None = Field(None, min_length=1, max_length=30)
    edges: list[EdgeIn] | None = Field(None, max_length=100)

    @model_validator(mode="after")
    def _graph(self) -> WorkflowUpdate:
        if (self.nodes is None) != (self.edges is None):
            raise ValueError("nodes and edges must be updated together")
        if self.nodes is not None and self.edges is not None:
            validate_graph(self.nodes, self.edges)
        return self


class NodeOut(CamelModel):
    id: uuid.UUID
    key: str
    name: str
    agent_id: uuid.UUID
    instructions: str
    target_url: str | None
    input_mapping: dict[str, Any]
    output_format: OutputFormat
    output_schema: dict[str, Any] | None
    timeout_seconds: int
    position: int


class EdgeOut(CamelModel):
    source: str
    target: str
    kind: WorkflowEdgeKind
    condition: dict[str, Any] | None


class WorkflowRunSummary(CamelModel):
    id: uuid.UUID
    status: WorkflowExecutionStatus
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime


class WorkflowOut(CamelModel):
    id: uuid.UUID
    name: str
    description: str
    status: WorkflowStatus
    config: WorkflowConfig
    input_schema: dict[str, Any] | None
    nodes: list[NodeOut]
    edges: list[EdgeOut]
    run_count: int = 0
    last_run: WorkflowRunSummary | None = None
    created_by_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class WorkflowRunRequest(CamelModel):
    input: dict[str, Any] = Field(default_factory=dict)


class WorkflowExecutionOut(CamelModel):
    id: uuid.UUID
    workflow_id: uuid.UUID
    status: WorkflowExecutionStatus
    input: dict[str, Any]
    node_results: dict[str, Any]
    path: list[str]
    current_node_key: str | None
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    executions: list[ExecutionOut] = Field(default_factory=list)


class WorkflowListQuery(CamelModel):
    search: str | None = Field(None, max_length=120)
    include_archived: bool = False

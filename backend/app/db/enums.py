"""Enumerations persisted as PostgreSQL enum types (values are lowercase strings)."""

from enum import StrEnum


class Role(StrEnum):
    OWNER = "owner"
    ADMIN = "admin"
    MEMBER = "member"


class CredentialStatus(StrEnum):
    UNTESTED = "untested"
    CONNECTED = "connected"
    INVALID = "invalid"


class AgentStatus(StrEnum):
    ACTIVE = "active"
    IDLE = "idle"
    PAUSED = "paused"
    ARCHIVED = "archived"


class ToolPermission(StrEnum):
    NAVIGATE = "navigate"
    CLICK = "click"
    TYPE = "type"
    FILL_FORM = "fill_form"
    SCREENSHOT = "screenshot"
    EXTRACT = "extract"
    DOWNLOAD = "download"
    READ_BROWSER_INFO = "read_browser_info"
    EXECUTE_JS = "execute_js"


class TaskStatus(StrEnum):
    DRAFT = "draft"
    QUEUED = "queued"
    RUNNING = "running"
    WAITING_FOR_APPROVAL = "waiting_for_approval"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class TaskPriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"


class OutputFormat(StrEnum):
    TEXT = "text"
    JSON = "json"
    CSV = "csv"
    STRUCTURED = "structured"


class ExecutionStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    PAUSED = "paused"
    WAITING_FOR_APPROVAL = "waiting_for_approval"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


TERMINAL_EXECUTION_STATUSES = frozenset({ExecutionStatus.COMPLETED, ExecutionStatus.FAILED, ExecutionStatus.CANCELLED})


class ExecutionTrigger(StrEnum):
    MANUAL = "manual"
    SCHEDULE = "schedule"
    RETRY = "retry"
    WORKFLOW = "workflow"
    API = "api"
    CHAT = "chat"


class LogLevel(StrEnum):
    DEBUG = "debug"
    INFO = "info"
    WARNING = "warning"
    ERROR = "error"


class ArtifactKind(StrEnum):
    SCREENSHOT = "screenshot"
    OUTPUT = "output"
    DOWNLOAD = "download"
    EXPORT = "export"
    OTHER = "other"


class BrowserSessionStatus(StrEnum):
    STARTING = "starting"
    READY = "ready"
    PAUSED = "paused"
    TAKEOVER = "takeover"
    #: A chat's browser kept open between messages (no run is using it).
    IDLE = "idle"
    CLOSED = "closed"
    ERROR = "error"


class WorkflowStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    ARCHIVED = "archived"


class WorkflowEdgeKind(StrEnum):
    SEQUENTIAL = "sequential"
    CONDITIONAL = "conditional"
    DELEGATION = "delegation"


class WorkflowExecutionStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class UsageKind(StrEnum):
    LLM_CALL = "llm_call"
    BROWSER_SECONDS = "browser_seconds"

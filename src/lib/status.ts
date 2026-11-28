import type {
  AgentStatus,
  CredentialStatus,
  ExecutionStatus,
  SessionStatus,
  TaskPriority,
  TaskStatus,
  WorkflowStatus,
} from "@/types";

export type Tone = "neutral" | "primary" | "info" | "success" | "warning" | "danger";

export interface StatusMeta {
  label: string;
  tone: Tone;
  /** Animated dot for in-progress states. */
  pulse?: boolean;
}

export const TASK_STATUS: Record<TaskStatus, StatusMeta> = {
  draft: { label: "Not run yet", tone: "neutral" },
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "info", pulse: true },
  waiting_approval: { label: "Waiting for approval", tone: "warning", pulse: true },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const AGENT_STATUS: Record<AgentStatus, StatusMeta> = {
  active: { label: "Active", tone: "success", pulse: true },
  idle: { label: "Idle", tone: "neutral" },
  paused: { label: "Paused", tone: "warning" },
};

export const SESSION_STATUS: Record<SessionStatus, StatusMeta> = {
  connecting: { label: "Connecting", tone: "info", pulse: true },
  live: { label: "Live", tone: "success", pulse: true },
  paused: { label: "Paused", tone: "warning" },
  takeover: { label: "Human control", tone: "primary", pulse: true },
  idle: { label: "Kept open", tone: "info" },
  ended: { label: "Ended", tone: "neutral" },
  error: { label: "Error", tone: "danger" },
};

export const EXECUTION_STATUS: Record<ExecutionStatus, StatusMeta> = {
  running: { label: "Running", tone: "info", pulse: true },
  succeeded: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const WORKFLOW_STATUS: Record<WorkflowStatus, StatusMeta> = {
  idle: { label: "Idle", tone: "neutral" },
  draft: { label: "Draft", tone: "neutral" },
  running: { label: "Running", tone: "info", pulse: true },
  succeeded: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

export const CREDENTIAL_STATUS: Record<CredentialStatus, StatusMeta> = {
  connected: { label: "Connected", tone: "success" },
  invalid: { label: "Invalid", tone: "danger" },
  untested: { label: "Untested", tone: "neutral" },
};

export const PRIORITY: Record<TaskPriority, StatusMeta> = {
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "info" },
  high: { label: "High", tone: "warning" },
  urgent: { label: "Urgent", tone: "danger" },
};

/** Tailwind classes per tone, shared by badges, dots and icons. */
export const TONE_CLASSES: Record<Tone, { badge: string; dot: string; text: string; soft: string }> = {
  neutral: { badge: "bg-muted text-muted-foreground ring-foreground/10", dot: "bg-muted-foreground", text: "text-muted-foreground", soft: "bg-muted" },
  primary: { badge: "bg-primary/12 text-primary ring-primary/25", dot: "bg-primary", text: "text-primary", soft: "bg-primary/12" },
  info: { badge: "bg-info/12 text-info ring-info/25", dot: "bg-info", text: "text-info", soft: "bg-info/12" },
  success: { badge: "bg-success/12 text-success ring-success/25", dot: "bg-success", text: "text-success", soft: "bg-success/12" },
  warning: { badge: "bg-warning/12 text-warning ring-warning/25", dot: "bg-warning", text: "text-warning", soft: "bg-warning/12" },
  danger: { badge: "bg-destructive/12 text-destructive ring-destructive/25", dot: "bg-destructive", text: "text-destructive", soft: "bg-destructive/12" },
};

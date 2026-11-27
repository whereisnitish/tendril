import { cn } from "@/lib/utils";
import {
  AGENT_STATUS,
  CREDENTIAL_STATUS,
  EXECUTION_STATUS,
  PRIORITY,
  SESSION_STATUS,
  TASK_STATUS,
  TONE_CLASSES,
  WORKFLOW_STATUS,
  type StatusMeta,
} from "@/lib/status";
import type {
  AgentStatus,
  CredentialStatus,
  ExecutionStatus,
  SessionStatus,
  TaskPriority,
  TaskStatus,
  WorkflowStatus,
} from "@/types";

export function StatusDot({ meta, className }: { meta: Pick<StatusMeta, "tone" | "pulse">; className?: string }) {
  const tone = TONE_CLASSES[meta.tone];
  return (
    <span className={cn("relative inline-flex size-1.5 shrink-0", className)} aria-hidden>
      {meta.pulse && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", tone.dot)} />}
      <span className={cn("relative inline-flex size-1.5 rounded-full", tone.dot)} />
    </span>
  );
}

export function StatusBadge({ meta, className }: { meta: StatusMeta; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        TONE_CLASSES[meta.tone].badge,
        className,
      )}
    >
      <StatusDot meta={meta} />
      {meta.label}
    </span>
  );
}

export const TaskStatusBadge = ({ status, className }: { status: TaskStatus; className?: string }) => (
  <StatusBadge meta={TASK_STATUS[status]} className={className} />
);
export const AgentStatusBadge = ({ status, className }: { status: AgentStatus; className?: string }) => (
  <StatusBadge meta={AGENT_STATUS[status]} className={className} />
);
export const SessionStatusBadge = ({ status, className }: { status: SessionStatus; className?: string }) => (
  <StatusBadge meta={SESSION_STATUS[status]} className={className} />
);
export const ExecutionStatusBadge = ({ status, className }: { status: ExecutionStatus; className?: string }) => (
  <StatusBadge meta={EXECUTION_STATUS[status]} className={className} />
);
export const WorkflowStatusBadge = ({ status, className }: { status: WorkflowStatus; className?: string }) => (
  <StatusBadge meta={WORKFLOW_STATUS[status]} className={className} />
);
export const CredentialStatusBadge = ({ status, className }: { status: CredentialStatus; className?: string }) => (
  <StatusBadge meta={CREDENTIAL_STATUS[status]} className={className} />
);

const PRIORITY_BARS: Record<TaskPriority, number> = { low: 1, medium: 2, high: 3, urgent: 4 };

/** Signal-bar style priority indicator with a text label. */
export function PriorityIndicator({ priority }: { priority: TaskPriority }) {
  const meta = PRIORITY[priority];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex items-end gap-px" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={cn(
              "w-[3px] rounded-[1px]",
              i <= PRIORITY_BARS[priority] ? TONE_CLASSES[meta.tone].dot : "bg-foreground/15",
            )}
            style={{ height: 3 + i * 2 }}
          />
        ))}
      </span>
      <span className={cn(priority === "urgent" && "text-destructive")}>{meta.label}</span>
    </span>
  );
}

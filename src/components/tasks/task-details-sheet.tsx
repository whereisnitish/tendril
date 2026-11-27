"use client";

import { CircleCheck, CircleX, ExternalLink, MonitorPlay, RotateCcw, RotateCcwClock } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PriorityIndicator, TaskStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useExecutions } from "@/hooks/api/use-sessions";
import { formatDateTime, formatDuration, hostname } from "@/lib/format";
import type { Agent, Task } from "@/types";
import { isActive, isCancellable, isFinished, isRetryable, type useTaskActions } from "./task-actions";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

export function TaskDetailsSheet({
  task,
  agent,
  open,
  onOpenChange,
  actions,
}: {
  task: Task | null;
  agent?: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: ReturnType<typeof useTaskActions>["actions"];
}) {
  const { data: executions } = useExecutions({});
  const execution = task ? executions?.find((e) => e.taskId === task.id) : undefined;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        {task && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-2">
                <TaskStatusBadge status={task.status} />
                <span className="font-mono text-xs text-muted-foreground">{task.id}</span>
              </div>
              <SheetTitle className="pr-6 text-base">{task.name}</SheetTitle>
              <SheetDescription className="flex items-center gap-1">
                <a href={task.targetUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
                  {hostname(task.targetUrl)} <ExternalLink className="size-3" />
                </a>
              </SheetDescription>
            </SheetHeader>

            <div className="scrollbar-thin flex-1 space-y-6 overflow-y-auto p-4">
              {isActive(task) && (
                <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Progress</span>
                    <span className="tabular-nums">{task.progress}%</span>
                  </div>
                  <Progress value={task.progress} />
                </div>
              )}

              {task.error && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{task.error}</div>
              )}

              <section className="space-y-2">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Instructions</h3>
                <p className="rounded-lg border bg-card p-3 text-sm leading-relaxed whitespace-pre-wrap">{task.instructions}</p>
              </section>

              <dl className="grid grid-cols-2 gap-4">
                <Field label="Agent">
                  {agent ? (
                    <Link href={`/dashboard/agents/${agent.id}`} className="inline-flex items-center gap-2 hover:underline">
                      <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />
                      <span className="truncate">{agent.name}</span>
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Deleted agent</span>
                  )}
                </Field>
                <Field label="Priority">
                  <PriorityIndicator priority={task.priority} />
                </Field>
                <Field label="Output format">{task.outputFormat.toUpperCase()}</Field>
                <Field label="Max retries">{task.maxRetries}</Field>
                <Field label="Timeout">{formatDuration(task.timeoutSeconds)}</Field>
                <Field label="Scheduled">{task.scheduledAt ? formatDateTime(task.scheduledAt) : "Run immediately"}</Field>
                <Field label="Created">{formatDateTime(task.createdAt)}</Field>
                <Field label="Started">{task.startedAt ? formatDateTime(task.startedAt) : "—"}</Field>
                <Field label="Finished">{task.finishedAt ? formatDateTime(task.finishedAt) : "—"}</Field>
                <Field label="Duration">{formatDuration(task.durationSeconds)}</Field>
              </dl>

              <section className="space-y-2">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Input variables</h3>
                {task.variables.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No variables.</p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {task.variables.map((v) => (
                      <div key={v.key} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
                        <code className="font-mono text-xs text-primary">{`{{${v.key}}}`}</code>
                        <span className="truncate text-muted-foreground">{v.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <SheetFooter className="flex-row flex-wrap border-t">
              {task.lastExecutionId && (
                <Button asChild size="sm" variant={isActive(task) ? "default" : "outline"}>
                  <Link href={`/dashboard/history/${task.lastExecutionId}`}>
                    <MonitorPlay /> {isActive(task) ? "Open live run" : "View last run"}
                  </Link>
                </Button>
              )}
              {task.status === "waiting_approval" && (
                <Button size="sm" variant="outline" onClick={() => actions.approve(task)}>
                  <CircleCheck /> Approve
                </Button>
              )}
              {isFinished(task) && (
                <Button asChild size="sm" variant="outline">
                  <Link href={execution ? `/dashboard/history/${execution.id}` : "/dashboard/history"}>
                    <RotateCcwClock /> {execution ? "View execution" : "Execution history"}
                  </Link>
                </Button>
              )}
              {isRetryable(task) && (
                <Button size="sm" variant="outline" onClick={() => actions.retry(task)}>
                  <RotateCcw /> Retry
                </Button>
              )}
              {isCancellable(task) && (
                <Button size="sm" variant="destructive" onClick={() => actions.askCancel(task)}>
                  <CircleX /> Cancel task
                </Button>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

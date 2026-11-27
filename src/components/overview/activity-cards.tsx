"use client";

import { CircleCheck, CircleX, Clock, Hand, ListChecks, MonitorPlay, Pause, Play, Square, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { EmptyState } from "@/components/shared/states";
import { SessionStatusBadge, TaskStatusBadge } from "@/components/shared/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgents } from "@/hooks/api/use-agents";
import { useActivity } from "@/hooks/api/use-analytics";
import { useSessions } from "@/hooks/api/use-sessions";
import { useTasks } from "@/hooks/api/use-tasks";
import { formatDuration, hostname, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ActivityKind, Agent, Task } from "@/types";

function ViewAll({ href, label = "View all" }: { href: string; label?: string }) {
  return (
    <Link href={href} className="text-xs text-muted-foreground hover:text-foreground">
      {label} →
    </Link>
  );
}

function RowSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-7 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function taskHref(t: Task) {
  if (t.lastExecutionId) return `/dashboard/history/${t.lastExecutionId}`;
  return "/dashboard/tasks";
}

/* ---------------------------------------------------------- Recent tasks */

export function RecentTasksCard() {
  const { data, isPending } = useTasks({ pageSize: 7, sortBy: "createdAt", sortDir: "desc" });
  const { data: agents = [] } = useAgents();
  const byId = new Map(agents.map((a) => [a.id, a]));
  const tasks = data?.items ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent task executions</CardTitle>
        <CardDescription>Latest runs across all agents</CardDescription>
        <CardAction>
          <ViewAll href="/dashboard/tasks" />
        </CardAction>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <RowSkeleton rows={7} />
        ) : tasks.length === 0 ? (
          <EmptyState icon={ListChecks} title="No tasks yet" description="Create a task to put an agent to work." className="py-8" />
        ) : (
          <ul className="-mx-2 divide-y divide-border/60">
            {tasks.map((t) => {
              const agent = byId.get(t.agentId);
              const live = t.status === "running" || t.status === "waiting_approval";
              return (
                <li key={t.id}>
                  <Link href={taskHref(t)} className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/40">
                    {agent ? <AgentAvatar icon={agent.icon} color={agent.color} size="sm" /> : <Skeleton className="size-7" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{t.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {agent?.name ?? "—"} · {hostname(t.targetUrl)}
                      </p>
                      {live && <Progress value={t.progress} className="mt-1.5 h-1 max-w-48" />}
                    </div>
                    <div className="hidden shrink-0 text-right text-xs text-muted-foreground sm:block">
                      <div className="tabular-nums">{t.durationSeconds ? formatDuration(t.durationSeconds) : live ? "In progress" : "—"}</div>
                      <div>{timeAgo(t.finishedAt ?? t.startedAt ?? t.createdAt)}</div>
                    </div>
                    <TaskStatusBadge status={t.status} className="shrink-0" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* --------------------------------------------------------- Activity feed */

const ACTIVITY_ICON: Record<ActivityKind, { icon: LucideIcon; className: string }> = {
  task_queued: { icon: Clock, className: "text-muted-foreground bg-muted" },
  task_started: { icon: Play, className: "text-info bg-info/12" },
  task_completed: { icon: CircleCheck, className: "text-success bg-success/12" },
  task_failed: { icon: CircleX, className: "text-destructive bg-destructive/12" },
  task_cancelled: { icon: Square, className: "text-muted-foreground bg-muted" },
  task_paused: { icon: Pause, className: "text-warning bg-warning/12" },
  task_resumed: { icon: Play, className: "text-info bg-info/12" },
  approval_requested: { icon: Hand, className: "text-warning bg-warning/12" },
};

export function ActivityFeedCard() {
  const { data: events = [], isPending } = useActivity(12);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent activity</CardTitle>
        <CardDescription>What your agents are doing right now</CardDescription>
        <CardAction>
          <ViewAll href="/dashboard/history" label="History" />
        </CardAction>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <RowSkeleton rows={8} />
        ) : events.length === 0 ? (
          <EmptyState icon={ListChecks} title="No activity yet" description="Runs show up here as agents start, finish or need you." className="py-8" />
        ) : (
          <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[13px] before:w-px before:bg-border">
            {events.map((e) => {
              const { icon: Icon, className } = ACTIVITY_ICON[e.kind];
              return (
                <li key={e.id} className="relative flex gap-3">
                  <span className={cn("z-10 flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-card", className)}>
                    <Icon className="size-3.5" />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-sm leading-snug">
                      {e.executionId ? (
                        <Link href={`/dashboard/history/${e.executionId}`} className="hover:underline">
                          {e.message}
                        </Link>
                      ) : (
                        e.message
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{timeAgo(e.timestamp)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------ Browser sessions */

export function RecentSessionsCard() {
  const { data: sessions = [], isPending } = useSessions();
  const { data: agents = [] } = useAgents();
  const byId = new Map<string, Agent>(agents.map((a) => [a.id, a]));
  const ordered = [...sessions]
    .sort((a, b) => {
      const liveA = a.status === "live" || a.status === "paused" || a.status === "takeover" ? 1 : 0;
      const liveB = b.status === "live" || b.status === "paused" || b.status === "takeover" ? 1 : 0;
      return liveB - liveA || b.startedAt.localeCompare(a.startedAt);
    })
    .slice(0, 4);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">Browser sessions</CardTitle>
        <CardDescription>Live and recent agent browsers</CardDescription>
        <CardAction>
          <ViewAll href="/dashboard/sessions" />
        </CardAction>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[16/10] w-full rounded-lg" />
            ))}
          </div>
        ) : ordered.length === 0 ? (
          <EmptyState icon={MonitorPlay} title="No browser sessions" description="Sessions appear here when an agent starts a task." className="py-8" />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {ordered.map((s) => {
              const agent = s.agentId ? byId.get(s.agentId) : undefined;
              const live = s.status === "live" || s.status === "paused" || s.status === "takeover" || s.status === "connecting";
              return (
                <Link
                  key={s.id}
                  href={live ? `/dashboard/sessions/${s.id}` : `/dashboard/history/${s.executionId}`}
                  className="group overflow-hidden rounded-lg ring-1 ring-foreground/10 transition hover:ring-primary/40"
                >
                  <div className="relative flex aspect-[16/9] items-center justify-center overflow-hidden bg-black/40 text-muted-foreground">
                    <MonitorPlay className="size-6" />
                    <div className="absolute top-2 left-2">
                      <SessionStatusBadge status={s.status} className="bg-background/80 backdrop-blur" />
                    </div>
                  </div>
                  <div className="space-y-1 border-t border-foreground/5 bg-muted/20 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />}
                      <span className="truncate text-sm font-medium">{s.taskName ?? (s.pageTitle || "Browser session")}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span className="truncate">{s.currentUrl ? hostname(s.currentUrl) : "—"}</span>
                      <span className="shrink-0">{timeAgo(s.startedAt)}</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

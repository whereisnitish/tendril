"use client";

import { Activity, ArrowUpRight, CircleCheck, CircleX, Clock, Gauge, ListChecks, Lock, MonitorPlay, ScrollText } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_PROPS, ChartLegend, GRID_PROPS, makeTooltip, STATUS_SERIES } from "@/components/charts/chart-kit";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState } from "@/components/shared/states";
import { ExecutionStatusBadge, PriorityIndicator, TaskStatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useActivity } from "@/hooks/api/use-analytics";
import { useCredentials } from "@/hooks/api/use-credentials";
import { useExecution, useExecutions } from "@/hooks/api/use-sessions";
import { useTasks } from "@/hooks/api/use-tasks";
import { modelName, providerInfo, TOOL_MAP, TOOLS } from "@/lib/catalog";
import { formatCompact, formatDateTime, formatDuration, formatNumber, formatPercent, formatTime, hostname, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Agent, Execution, LogEntry } from "@/types";

/* -------------------------------------------------------------- Overview */

const EXEC_COLORS: Record<Execution["status"], string> = {
  succeeded: STATUS_SERIES.good,
  failed: STATUS_SERIES.critical,
  cancelled: "var(--muted-foreground)",
  running: "var(--chart-1)",
};

interface RunDatum {
  label: string;
  minutes: number;
  execution: Execution;
}

const RunTooltip = makeTooltip<RunDatum>((d) => ({
  title: d.execution.taskName,
  rows: [
    { label: "Status", value: d.execution.status, color: EXEC_COLORS[d.execution.status] },
    { label: "Duration", value: formatDuration(d.execution.durationSeconds) },
    { label: "Tokens", value: d.execution.tokens ? formatCompact(d.execution.tokens.input + d.execution.tokens.output) : "—" },
    { label: "Started", value: formatDateTime(d.execution.startedAt) },
  ],
}));

export function OverviewTab({ agent }: { agent: Agent }) {
  const { data: executions, isPending } = useExecutions({ agentId: agent.id });
  const total = agent.tasksCompleted + agent.tasksFailed;
  const recent = (executions ?? []).slice(0, 8);

  const chartData = useMemo<RunDatum[]>(
    () =>
      (executions ?? [])
        .slice(0, 14)
        .reverse()
        .map((e) => ({ label: formatDateTime(e.startedAt), minutes: Number((e.durationSeconds / 60).toFixed(2)), execution: e })),
    [executions],
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Tasks completed" value={formatNumber(agent.tasksCompleted)} icon={CircleCheck} hint="All time" />
        <StatCard label="Tasks failed" value={formatNumber(agent.tasksFailed)} icon={CircleX} hint="All time" />
        <StatCard label="Success rate" value={total ? formatPercent(agent.tasksCompleted / total) : "—"} icon={Gauge} hint={`${formatNumber(total)} total runs`} />
        <StatCard label="Avg. duration" value={agent.avgDurationSeconds ? formatDuration(agent.avgDurationSeconds) : "—"} icon={Clock} hint={`Last run ${timeAgo(agent.lastExecutionAt)}`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader>
            <CardTitle>Recent run durations</CardTitle>
            <CardDescription>Last {chartData.length || 0} executions, oldest to newest</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {isPending ? (
              <Skeleton className="h-56 w-full" />
            ) : chartData.length === 0 ? (
              <div className="flex h-56 items-center justify-center text-sm text-muted-foreground">No executions recorded yet.</div>
            ) : (
              <>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 4, right: 4, left: -12, bottom: 0 }} barCategoryGap="20%">
                      <CartesianGrid {...GRID_PROPS} />
                      <XAxis dataKey="label" {...AXIS_PROPS} tick={false} height={4} />
                      <YAxis {...AXIS_PROPS} width={44} tickFormatter={(v: number) => `${v}m`} />
                      <Tooltip content={<RunTooltip />} cursor={{ fill: "var(--muted)", opacity: 0.4 }} />
                      <Bar dataKey="minutes" radius={[4, 4, 0, 0]} maxBarSize={28}>
                        {chartData.map((d) => (
                          <Cell key={d.execution.id} fill={EXEC_COLORS[d.execution.status]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <ChartLegend
                  items={[
                    { label: "Succeeded", color: EXEC_COLORS.succeeded },
                    { label: "Failed", color: EXEC_COLORS.failed },
                    { label: "Cancelled", color: EXEC_COLORS.cancelled },
                  ]}
                />
              </>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 pb-0 xl:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle>Recent executions</CardTitle>
            <CardDescription>Open a run to inspect its timeline and output</CardDescription>
          </CardHeader>
          {isPending ? (
            <div className="space-y-2 px-4 pb-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <p className="px-4 pb-6 text-sm text-muted-foreground">No executions yet. Run the agent to see results here.</p>
          ) : (
            <ul className="divide-y border-t">
              {recent.map((e) => (
                <li key={e.id}>
                  <Link href={`/dashboard/history/${e.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{e.taskName}</p>
                      <p className="text-xs text-muted-foreground">
                        {timeAgo(e.startedAt)} · {formatDuration(e.durationSeconds)}
                      </p>
                    </div>
                    <ExecutionStatusBadge status={e.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- Tasks */

export function TasksTab({ agent }: { agent: Agent }) {
  const { data, isPending } = useTasks({ agentId: agent.id, pageSize: 50 });
  const tasks = data?.items ?? [];

  if (isPending) {
    return (
      <Card className="gap-2 p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </Card>
    );
  }
  if (tasks.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="No tasks assigned"
        description="Tasks you assign to this agent will appear here."
        action={
          <Link href="/dashboard/tasks/new" className="text-sm font-medium text-primary hover:underline">
            Create a task
          </Link>
        }
      />
    );
  }
  return (
    <Card className="p-0">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Task</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden md:table-cell">Priority</TableHead>
            <TableHead className="hidden sm:table-cell">Created</TableHead>
            <TableHead className="hidden text-right lg:table-cell">Duration</TableHead>
            <TableHead className="pr-4 text-right">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((t) => {
            const live = t.status === "running" || t.status === "waiting_approval";
            return (
              <TableRow key={t.id}>
                <TableCell className="max-w-xs pl-4">
                  <p className="truncate font-medium">{t.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{hostname(t.targetUrl)}</p>
                </TableCell>
                <TableCell>
                  <div className="space-y-1">
                    <TaskStatusBadge status={t.status} />
                    {live && <p className="text-[11px] text-muted-foreground tabular-nums">{t.progress}% complete</p>}
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <PriorityIndicator priority={t.priority} />
                </TableCell>
                <TableCell className="hidden text-muted-foreground sm:table-cell">{timeAgo(t.createdAt)}</TableCell>
                <TableCell className="hidden text-right text-muted-foreground tabular-nums lg:table-cell">{formatDuration(t.durationSeconds)}</TableCell>
                <TableCell className="pr-4 text-right">
                  {t.lastExecutionId ? (
                    <Link
                      href={`/dashboard/history/${t.lastExecutionId}`}
                      className={cn("inline-flex items-center gap-1 text-xs font-medium hover:underline", live ? "text-primary" : "text-muted-foreground")}
                    >
                      {live ? (
                        <>
                          <MonitorPlay className="size-3.5" /> Watch live
                        </>
                      ) : (
                        <>
                          Session <ArrowUpRight className="size-3" />
                        </>
                      )}
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

/* --------------------------------------------------------- Configuration */

function ConfigRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export function ConfigurationTab({ agent }: { agent: Agent }) {
  const { data: credentials } = useCredentials();
  const cred = credentials?.find((c) => c.id === agent.llm.credentialId);
  const provider = providerInfo(agent.llm.provider);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>LLM</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <ConfigRow label="Provider">
              <span className="inline-flex items-center gap-2">
                <ProviderLogo provider={agent.llm.provider} size="xs" /> {provider.name}
              </span>
            </ConfigRow>
            <ConfigRow label="Model">{modelName(agent.llm.provider, agent.llm.model)}</ConfigRow>
            <ConfigRow label="API key">
              {!provider.requiresApiKey ? (
                "Not required"
              ) : cred ? (
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="size-3 text-muted-foreground" /> {cred.name}
                  <span className="font-mono text-xs text-muted-foreground">{cred.maskedKey}</span>
                </span>
              ) : (
                <Link href="/dashboard/api-keys" className="text-destructive hover:underline">
                  Missing — add a key
                </Link>
              )}
            </ConfigRow>
            <ConfigRow label="Temperature">{agent.llm.temperature.toFixed(1)}</ConfigRow>
            <ConfigRow label="Max execution steps">{agent.llm.maxSteps}</ConfigRow>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Browser</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <ConfigRow label="Browser">
              <span className="capitalize">{agent.browser.browser}</span> · {agent.browser.headless ? "Headless" : "Headed"}
            </ConfigRow>
            <ConfigRow label="Viewport">
              {agent.browser.viewport.width}×{agent.browser.viewport.height}
            </ConfigRow>
            <ConfigRow label="Timeout">{agent.browser.timeoutSeconds}s</ConfigRow>
            <ConfigRow label="Max navigation steps">{agent.browser.maxNavigationSteps}</ConfigRow>
            <ConfigRow label="Session persistence">{agent.browser.persistSession ? "On" : "Off"}</ConfigRow>
            <ConfigRow label="Screenshot capture">{agent.browser.captureScreenshots ? "On" : "Off"}</ConfigRow>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tools & permissions</CardTitle>
          <CardDescription>
            {agent.tools.length} of {TOOLS.length} tools enabled
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {TOOLS.map((tool) => {
              const on = agent.tools.includes(tool.id);
              return (
                <li key={tool.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className={cn(!on && "text-muted-foreground line-through decoration-muted-foreground/40")}>{tool.name}</span>
                  {on ? (
                    <Badge variant={TOOL_MAP[tool.id].risk === "high" ? "destructive" : "secondary"}>Allowed</Badge>
                  ) : (
                    <span className="text-xs text-muted-foreground">Disabled</span>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>System instructions</CardTitle>
          <CardDescription>Applied to every task this agent runs</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="scrollbar-thin max-h-80 overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {agent.systemInstructions}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------- Activity log */

const LOG_LEVEL_CLASS: Record<LogEntry["level"], string> = {
  debug: "text-muted-foreground/70",
  info: "text-info",
  warn: "text-warning",
  error: "text-destructive",
};

export function ActivityTab({ agent }: { agent: Agent }) {
  const { data: activity, isPending } = useActivity(60);
  const { data: executions } = useExecutions({ agentId: agent.id });
  const latestId = executions?.[0]?.id ?? "";
  const { data: latest } = useExecution(latestId);
  const events = (activity ?? []).filter((e) => e.agentId === agent.id);
  const logs = latestId && latest ? latest.logs.slice(-40) : [];

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
          <CardDescription>Lifecycle events for this agent</CardDescription>
        </CardHeader>
        <CardContent>
          {isPending ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <EmptyState icon={Activity} title="No recent activity" description="Runs, pauses and edits will appear here." className="py-10" />
          ) : (
            <ol className="relative space-y-4 border-l pl-5">
              {events.map((e) => (
                <li key={e.id} className="relative">
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-1.5 -left-[24.5px] size-2 rounded-full ring-4 ring-card",
                      e.kind === "task_failed" ? "bg-destructive" : e.kind === "task_completed" ? "bg-success" : e.kind === "approval_requested" || e.kind === "task_paused" ? "bg-warning" : "bg-info",
                    )}
                  />
                  <p className="text-sm">{e.message}</p>
                  <p className="text-xs text-muted-foreground">
                    {timeAgo(e.timestamp)} · {formatDateTime(e.timestamp)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="size-4 text-muted-foreground" /> Latest execution log
          </CardTitle>
          <CardDescription>
            {latest ? (
              <Link href={`/dashboard/history/${latest.id}`} className="hover:underline">
                {latest.taskName} · {timeAgo(latest.startedAt)}
              </Link>
            ) : (
              "Log output from the most recent run"
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{executions && executions.length === 0 ? "No runs yet." : "Loading log…"}</p>
          ) : (
            <div className="scrollbar-thin max-h-96 overflow-auto rounded-lg border bg-background/70 p-3 font-mono text-[11px] leading-relaxed">
              {logs.map((l) => (
                <div key={l.id} className="flex gap-2">
                  <span className="shrink-0 text-muted-foreground/60 tabular-nums">{formatTime(l.timestamp)}</span>
                  <span className={cn("w-10 shrink-0 uppercase", LOG_LEVEL_CLASS[l.level])}>{l.level}</span>
                  <span className="min-w-0 break-words text-foreground/85">{l.message}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

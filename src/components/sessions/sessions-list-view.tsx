"use client";

import { Eye, ListChecks, MessagesSquare, MonitorPlay } from "lucide-react";
import Link from "next/link";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PageHeader } from "@/components/shared/page-header";
import { SessionStatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAgents } from "@/hooks/api/use-agents";
import { useSessions } from "@/hooks/api/use-sessions";
import { formatDateTime, formatDuration, hostname, timeAgo } from "@/lib/format";
import type { Agent, BrowserSession } from "@/types";

export function isSessionActive(status: BrowserSession["status"]) {
  return status === "live" || status === "paused" || status === "takeover" || status === "connecting";
}

function durationSeconds(s: BrowserSession) {
  return s.endedAt ? (new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 1000 : undefined;
}

function LiveSessionCard({ session, agent }: { session: BrowserSession; agent?: Agent }) {
  return (
    <Card className="gap-0 py-0 transition-shadow hover:ring-primary/30">
      <Link
        href={`/dashboard/sessions/${session.id}`}
        className="relative flex aspect-[16/9] flex-col items-center justify-center gap-2 overflow-hidden border-b bg-black/40 text-muted-foreground"
        aria-label={`Watch ${session.taskName ?? "this session"} live`}
      >
        <MonitorPlay className="size-7" />
        <span className="max-w-[80%] truncate font-mono text-xs">{session.currentUrl ? hostname(session.currentUrl) : "Starting browser…"}</span>
        <div className="absolute top-2 left-2">
          <SessionStatusBadge status={session.status} className="bg-background/80 backdrop-blur" />
        </div>
      </Link>
      <div className="space-y-3 p-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{session.taskName ?? "Untitled task"}</p>
          <p className="truncate text-xs text-muted-foreground">{session.pageTitle || "—"}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />}
          <span className="truncate">{agent?.name ?? "Agent"}</span>
          <span className="ml-auto shrink-0">{timeAgo(session.startedAt)}</span>
        </div>
        <Button size="sm" className="w-full" asChild>
          <Link href={`/dashboard/sessions/${session.id}`}>
            <Eye /> {session.liveViewAvailable ? "Watch live" : "Open"}
          </Link>
        </Button>
      </div>
    </Card>
  );
}

export function SessionsListView() {
  const { data: sessions, isPending, isError, refetch } = useSessions();
  const { data: agents } = useAgents();
  const agentById = new Map((agents ?? []).map((a) => [a.id, a]));
  const live = (sessions ?? []).filter((s) => isSessionActive(s.status));
  const recent = (sessions ?? []).filter((s) => !isSessionActive(s.status));

  return (
    <>
      <PageHeader
        title="Browser Sessions"
        description="Every run gets its own isolated browser. Watch agents work live, take control when needed, and review finished runs."
        actions={
          <Button asChild>
            <Link href="/dashboard/chat">
              <MessagesSquare /> Give an agent a task
            </Link>
          </Button>
        }
      />

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : (
        <div className="space-y-10">
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-medium">Live now</h2>
              {!isPending && <span className="text-sm text-muted-foreground tabular-nums">{live.length}</span>}
            </div>
            {isPending ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-72 rounded-xl" />
                ))}
              </div>
            ) : live.length === 0 ? (
              <EmptyState
                icon={MonitorPlay}
                title="No live sessions"
                description="When an agent starts working, its browser appears here so you can watch it."
                action={
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/dashboard/chat">Open chat</Link>
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {live.map((s) => (
                  <LiveSessionCard key={s.id} session={s} agent={s.agentId ? agentById.get(s.agentId) : undefined} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-medium">Recent sessions</h2>
            {isPending ? (
              <Skeleton className="h-64 rounded-xl" />
            ) : recent.length === 0 ? (
              <EmptyState icon={ListChecks} title="No finished sessions yet" description="Completed, failed and stopped runs are listed here." />
            ) : (
              <Card className="py-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Task</TableHead>
                      <TableHead className="hidden md:table-cell">Agent</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden sm:table-cell">Started</TableHead>
                      <TableHead className="hidden sm:table-cell">Duration</TableHead>
                      <TableHead className="pr-4 text-right">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recent.map((s) => {
                      const agent = s.agentId ? agentById.get(s.agentId) : undefined;
                      return (
                        <TableRow key={s.id}>
                          <TableCell className="max-w-[260px] pl-4">
                            <Link href={`/dashboard/history/${s.executionId}`} className="block truncate font-medium hover:underline">
                              {s.taskName ?? "Untitled task"}
                            </Link>
                            <span className="block truncate font-mono text-xs text-muted-foreground">{s.currentUrl ? hostname(s.currentUrl) : "—"}</span>
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <span className="flex items-center gap-2">
                              {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />}
                              <span className="truncate">{agent?.name ?? "—"}</span>
                            </span>
                          </TableCell>
                          <TableCell>
                            <SessionStatusBadge status={s.status} />
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDateTime(s.startedAt)}</TableCell>
                          <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">{formatDuration(durationSeconds(s))}</TableCell>
                          <TableCell className="pr-4 text-right">
                            <Button variant="ghost" size="sm" asChild>
                              <Link href={`/dashboard/history/${s.executionId}`}>View run</Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Card>
            )}
          </section>
        </div>
      )}
    </>
  );
}

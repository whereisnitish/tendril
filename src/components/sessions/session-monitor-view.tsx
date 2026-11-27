"use client";

import { ArrowLeft, RotateCcwClock } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { AwaitingCard } from "@/components/chat/awaiting-card";
import { BrowserPanel } from "@/components/chat/browser-panel";
import { StepRow } from "@/components/chat/chat-turn";
import { buildRunView } from "@/components/chat/run-model";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { SessionStatusBadge } from "@/components/shared/status-badge";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRunEvents } from "@/hooks/backend/use-chat";
import { useRunStream } from "@/hooks/backend/use-run-stream";
import { useAgents } from "@/hooks/api/use-agents";
import { useSession } from "@/hooks/api/use-sessions";
import { isSessionActive } from "./sessions-list-view";

/** Live view of one browser session: the real browser, the agent's steps, and the controls. */
export function SessionMonitorView({ id }: { id: string }) {
  const { data: session, isPending, isError, refetch } = useSession(id);
  const { data: agents } = useAgents();
  const active = !!session && isSessionActive(session.status);
  const executionId = session?.executionId ?? null;

  const stream = useRunStream(active ? executionId : null, { onTerminal: () => void refetch() });
  const past = useRunEvents(executionId ?? "none", !!executionId && !active);
  const run = useMemo(
    () => (session ? buildRunView(active ? stream.events : (past.data ?? []), active ? "running" : null) : null),
    [stream.events, past.data, active, session],
  );

  if (isPending) return <SessionMonitorSkeleton />;
  if (isError || !session || !run) {
    return (
      <div className="p-6">
        <ErrorState title="Session not found" description="It may belong to another workspace, or the link is wrong." onRetry={() => void refetch()} />
      </div>
    );
  }

  const agent = session.agentId ? agents?.find((a) => a.id === session.agentId) : undefined;

  return (
    <div className="flex h-[calc(100svh-3.5rem)] flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Back to sessions">
          <Link href="/dashboard/sessions">
            <ArrowLeft />
          </Link>
        </Button>
        {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="sm" />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">{session.taskName ?? "Browser session"}</h1>
          <p className="truncate text-xs text-muted-foreground">{agent?.name ?? "Agent"}</p>
        </div>
        <SessionStatusBadge status={session.status} />
        <Button variant="outline" size="sm" asChild>
          <Link href={`/dashboard/history/${session.executionId}`}>
            <RotateCcwClock /> Run details
          </Link>
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
        <div className="min-h-[320px]">
          <BrowserPanel executionId={session.executionId} run={run} agentName={agent?.name} />
        </div>
        <aside aria-label="Agent steps" className="flex min-h-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
          <div className="border-b px-4 py-2.5 text-sm font-medium">Steps</div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {run.status === "waiting_for_approval" && run.awaiting && (
              <AwaitingCard executionId={session.executionId} awaiting={run.awaiting} agentName={agent?.name ?? "The agent"} canTakeOver={run.browserLive} />
            )}
            {run.steps.length === 0 ? (
              <p className="text-sm text-muted-foreground">{active ? "Waiting for the agent's first step…" : "No steps were recorded."}</p>
            ) : (
              <ol className="space-y-1.5" aria-live="polite">
                {run.steps.map((s) => (
                  <StepRow key={s.key} step={s} />
                ))}
              </ol>
            )}
            {run.error && (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">{run.error.message || run.error.code}</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export function SessionMonitorSkeleton() {
  return (
    <div className="grid h-[calc(100svh-3.5rem)] gap-3 p-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
      <Skeleton className="h-full" />
      <Skeleton className="hidden h-full lg:block" />
    </div>
  );
}

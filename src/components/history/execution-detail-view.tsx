"use client";

import { ArrowLeft, Copy, Download, MonitorPlay, OctagonX, RotateCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { ErrorState } from "@/components/shared/states";
import { ExecutionStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgents } from "@/hooks/api/use-agents";
import { useExecution } from "@/hooks/api/use-sessions";
import { useRetryTask, useRunTask } from "@/hooks/api/use-tasks";
import { modelName, providerInfo } from "@/lib/catalog";
import { formatCompact, formatDateTime, formatDuration, formatNumber, formatUsd, timeAgo } from "@/lib/format";
import type { Screenshot, ToolCall } from "@/types";
import { downloadOutput } from "./download";
import { LogsPanel, OutputPanel, ScreenshotDialog, ScreenshotGrid, ToolCallsTable } from "./execution-panels";
import { ExecutionTimeline } from "./execution-timeline";

export function ExecutionDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data: execution, isPending, isError, refetch } = useExecution(id);
  const { data: agents = [] } = useAgents();
  const retry = useRetryTask();
  const runAgain = useRunTask();
  const [shot, setShot] = useState<Screenshot | null>(null);

  if (isPending) return <ExecutionDetailSkeleton />;

  if (isError || !execution) {
    return (
      <ErrorState
        title="Execution not found"
        description="This run may have been removed from history, or the link is incorrect."
        onRetry={() => void refetch()}
        className="mt-6"
      />
    );
  }

  const agent = agents.find((a) => a.id === execution.agentId);
  const toolCalls: ToolCall[] = execution.steps.flatMap((s) => (s.toolCall ? [s.toolCall] : []));
  const output = execution.output;

  // The backend retries only failed/cancelled runs; a finished task is simply run again.
  const rerunMutation = execution.status === "failed" || execution.status === "cancelled" ? retry : runAgain;
  const rerun = () =>
    rerunMutation.mutate(execution.taskId, {
      onSuccess: (task) => {
        toast.success("Task queued", { description: `“${task.name}” will start shortly.` });
        router.push("/dashboard/tasks");
      },
    });

  const copyOutput = async () => {
    if (!output) return;
    try {
      await navigator.clipboard.writeText(output.content);
      toast.success("Output copied to clipboard");
    } catch {
      toast.error("Clipboard access was blocked by the browser");
    }
  };

  return (
    <div>
      <Button variant="ghost" size="sm" asChild className="mb-3 -ml-2 text-muted-foreground">
        <Link href="/dashboard/history">
          <ArrowLeft /> Execution history
        </Link>
      </Button>

      <PageHeader
        title={execution.taskName}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ExecutionStatusBadge status={execution.status} />
            <span className="font-mono text-xs">{execution.id}</span>
            <span aria-hidden>·</span>
            <span>Started {timeAgo(execution.startedAt)}</span>
          </span>
        }
        actions={
          <>
            {execution.sessionId && execution.status === "running" && (
              <Button variant="outline" asChild>
                <Link href={`/dashboard/sessions/${execution.sessionId}`}>
                  <MonitorPlay /> Watch live
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={copyOutput} disabled={!output}>
              <Copy /> Copy output
            </Button>
            <Button variant="outline" onClick={() => output && downloadOutput(output.content, output.format, execution.taskName)} disabled={!output}>
              <Download /> Download output
            </Button>
            <Button onClick={rerun} disabled={rerunMutation.isPending || execution.status === "running"}>
              <RotateCw className={rerunMutation.isPending ? "animate-spin" : undefined} /> Run again
            </Button>
          </>
        }
      />

      <Card className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3 lg:grid-cols-6">
        <Meta label="Agent">
          {agent ? (
            <Link href={`/dashboard/agents/${agent.id}`} className="flex min-w-0 items-center gap-2 hover:underline">
              <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />
              <span className="truncate">{agent.name}</span>
            </Link>
          ) : (
            <span className="text-muted-foreground">Archived agent</span>
          )}
        </Meta>
        <Meta label="Model">
          <span className="flex min-w-0 items-center gap-2">
            <ProviderLogo provider={execution.provider} size="xs" />
            <span className="truncate" title={providerInfo(execution.provider).name}>
              {modelName(execution.provider, execution.model)}
            </span>
          </span>
        </Meta>
        <Meta label="Started">{formatDateTime(execution.startedAt)}</Meta>
        <Meta label="Duration">{formatDuration(execution.durationSeconds)}</Meta>
        <Meta label="Tokens">
          {execution.tokens ? (
            <span title={`Input ${formatNumber(execution.tokens.input)} · Output ${formatNumber(execution.tokens.output)}`}>
              {formatCompact(execution.tokens.input + execution.tokens.output)}
              <span className="ml-1 text-xs text-muted-foreground">
                ({formatCompact(execution.tokens.input)} in / {formatCompact(execution.tokens.output)} out)
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground" title="The provider reported no usage for this run">—</span>
          )}
        </Meta>
        <Meta label="Cost">{execution.costUsd != null ? formatUsd(execution.costUsd) : <span className="text-muted-foreground">—</span>}</Meta>
      </Card>

      {execution.error && (
        <div
          role="alert"
          className={`mb-6 flex gap-3 rounded-xl border px-4 py-3 ${execution.status === "failed" ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/30"}`}
        >
          <OctagonX className={`mt-0.5 size-4 shrink-0 ${execution.status === "failed" ? "text-destructive" : "text-muted-foreground"}`} />
          <div className="min-w-0">
            <p className="text-sm font-medium">{execution.status === "failed" ? "Run failed" : "Run cancelled"}</p>
            <p className="text-sm break-words text-muted-foreground">{execution.error}</p>
          </div>
        </div>
      )}

      <Tabs defaultValue="timeline" className="gap-4">
        <div className="scrollbar-thin -mx-1 overflow-x-auto px-1">
          <TabsList variant="line">
            <TabsTrigger value="timeline">Timeline · {execution.steps.length}</TabsTrigger>
            <TabsTrigger value="tools">Tool calls · {toolCalls.length}</TabsTrigger>
            <TabsTrigger value="screenshots">Screenshots · {execution.screenshots.length}</TabsTrigger>
            <TabsTrigger value="logs">Logs · {execution.logs.length}</TabsTrigger>
            <TabsTrigger value="output">Output</TabsTrigger>
          </TabsList>
        </div>
        <Card className="px-5 py-5">
          <TabsContent value="timeline">
            <ExecutionTimeline steps={execution.steps} screenshots={execution.screenshots} onOpenScreenshot={setShot} />
          </TabsContent>
          <TabsContent value="tools">
            <ToolCallsTable calls={toolCalls} />
          </TabsContent>
          <TabsContent value="screenshots">
            <ScreenshotGrid screenshots={execution.screenshots} onOpen={setShot} />
          </TabsContent>
          <TabsContent value="logs">
            <LogsPanel logs={execution.logs} />
          </TabsContent>
          <TabsContent value="output">
            <OutputPanel execution={execution} />
          </TabsContent>
        </Card>
      </Tabs>

      <ScreenshotDialog shot={shot} onClose={() => setShot(null)} />
    </div>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-medium tabular-nums">{children}</div>
    </div>
  );
}

export function ExecutionDetailSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-6 w-36" />
      <div className="space-y-2">
        <Skeleton className="h-8 w-2/3 max-w-lg" />
        <Skeleton className="h-4 w-60" />
      </div>
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-8 w-96 max-w-full" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}

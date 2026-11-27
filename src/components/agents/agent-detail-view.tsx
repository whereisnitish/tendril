"use client";

import { ArrowLeft, Bot, Copy, MessagesSquare, Pause, Pencil, Play, Trash } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageContainer } from "@/components/layout/page-container";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { EmptyState } from "@/components/shared/states";
import { AgentStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgent } from "@/hooks/api/use-agents";
import { modelName, providerInfo } from "@/lib/catalog";
import { formatDate } from "@/lib/format";
import { DeleteAgentDialog, useAgentActions } from "./agent-actions";
import { ActivityTab, ConfigurationTab, OverviewTab, TasksTab } from "./agent-detail-tabs";

export function AgentDetailSkeleton() {
  return (
    <PageContainer>
      <div className="flex items-start gap-3 pb-6">
        <Skeleton className="size-12 rounded-xl" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
      </div>
      <Skeleton className="mb-6 h-8 w-80" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="mt-6 h-72 rounded-xl" />
    </PageContainer>
  );
}

export function AgentDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data: agent, isPending, isError } = useAgent(id);
  const actions = useAgentActions();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (isPending) return <AgentDetailSkeleton />;
  if (isError || !agent) {
    return (
      <PageContainer>
        <EmptyState
          icon={Bot}
          title="Agent not found"
          description="This agent may have been deleted, or the link is incorrect."
          action={
            <Button asChild variant="outline">
              <Link href="/dashboard/agents">
                <ArrowLeft /> Back to agents
              </Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const paused = agent.status === "paused";

  return (
    <PageContainer>
      <PageHeader
        leading={<AgentAvatar icon={agent.icon} color={agent.color} size="lg" />}
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {agent.name}
            <AgentStatusBadge status={agent.status} />
          </span>
        }
        description={
          <>
            <span className="block">{agent.description}</span>
            <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <ProviderLogo provider={agent.llm.provider} size="xs" />
                {providerInfo(agent.llm.provider).name} · {modelName(agent.llm.provider, agent.llm.model)}
              </span>
              <span aria-hidden>·</span>
              <span>Created {formatDate(agent.createdAt)}</span>
            </span>
          </>
        }
        actions={
          <>
            <Button onClick={() => actions.run(agent)} disabled={agent.status === "paused"}>
              <MessagesSquare /> Give it a task
            </Button>
            <Button variant="outline" asChild>
              <Link href={`/dashboard/agents/${agent.id}/edit`}>
                <Pencil /> Edit
              </Link>
            </Button>
            <Button variant="outline" onClick={() => actions.togglePause(agent)} disabled={actions.pending.status}>
              {paused ? (
                <>
                  <Play /> Resume
                </>
              ) : (
                <>
                  <Pause /> Pause
                </>
              )}
            </Button>
            <Button variant="outline" size="icon" aria-label="Duplicate agent" onClick={() => actions.duplicate(agent, true)} disabled={actions.pending.duplicate}>
              <Copy />
            </Button>
            <Button variant="destructive" size="icon" aria-label="Delete agent" onClick={() => setConfirmDelete(true)}>
              <Trash />
            </Button>
          </>
        }
      />

      <Tabs defaultValue="overview" className="gap-6">
        <div className="scrollbar-thin -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList variant="line" className="w-full justify-start border-b pb-0">
            <TabsTrigger value="overview" className="flex-none">Overview</TabsTrigger>
            <TabsTrigger value="tasks" className="flex-none">Tasks</TabsTrigger>
            <TabsTrigger value="configuration" className="flex-none">Configuration</TabsTrigger>
            <TabsTrigger value="activity" className="flex-none">Activity logs</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview">
          <OverviewTab agent={agent} />
        </TabsContent>
        <TabsContent value="tasks">
          <TasksTab agent={agent} />
        </TabsContent>
        <TabsContent value="configuration">
          <ConfigurationTab agent={agent} />
        </TabsContent>
        <TabsContent value="activity">
          <ActivityTab agent={agent} />
        </TabsContent>
      </Tabs>

      <DeleteAgentDialog agent={agent} open={confirmDelete} onOpenChange={setConfirmDelete} onDeleted={() => router.push("/dashboard/agents")} />
    </PageContainer>
  );
}

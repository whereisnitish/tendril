"use client";

import { ArrowLeft, Bot } from "lucide-react";
import Link from "next/link";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgent } from "@/hooks/api/use-agents";
import { AgentBuilder } from "./agent-builder";

export function NewAgentView() {
  return (
    <PageContainer className="max-w-6xl">
      <PageHeader
        title="Create agent"
        description="Configure an AI agent that operates a real browser: its model, its Playwright browser and exactly which actions it is allowed to take."
      />
      <AgentBuilder mode="create" />
    </PageContainer>
  );
}

export function BuilderSkeleton() {
  return (
    <PageContainer className="max-w-6xl">
      <div className="space-y-2 pb-6">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10">
        <div className="hidden space-y-2 lg:block">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
        <Skeleton className="h-[480px] rounded-xl" />
      </div>
    </PageContainer>
  );
}

export function EditAgentView({ id }: { id: string }) {
  const { data: agent, isPending, isError } = useAgent(id);
  if (isPending) return <BuilderSkeleton />;
  if (isError || !agent) {
    return (
      <PageContainer>
        <EmptyState
          icon={Bot}
          title="Agent not found"
          description="This agent may have been deleted."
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
  return (
    <PageContainer className="max-w-6xl">
      <PageHeader title={`Edit ${agent.name}`} description="Changes apply to the next run. Tasks already running keep their current configuration." />
      {/* key resets the form if the user navigates between two different agents' edit pages */}
      <AgentBuilder key={agent.id} mode="edit" agent={agent} />
    </PageContainer>
  );
}

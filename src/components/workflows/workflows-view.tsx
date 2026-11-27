"use client";

import { Copy, Ellipsis, LoaderCircle, Play, Plus, Trash, Workflow as WorkflowIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { WorkflowStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgents } from "@/hooks/api/use-agents";
import { useDeleteWorkflow, useDuplicateWorkflow, useRunWorkflow, useWorkflows } from "@/hooks/api/use-workflows";
import { formatDate, timeAgo } from "@/lib/format";
import type { Agent, Workflow } from "@/types";
import { CreateWorkflowDialog } from "./create-workflow-dialog";
import { WorkflowPipeline } from "./workflow-pipeline";

function WorkflowCard({ workflow, agents, onDelete }: { workflow: Workflow; agents: Agent[]; onDelete: (w: Workflow) => void }) {
  const run = useRunWorkflow();
  const duplicate = useDuplicateWorkflow();
  const running = workflow.status === "running";

  async function handleRun() {
    try {
      await run.mutateAsync(workflow.id);
      toast.success("Workflow started", { description: `${workflow.name} runs its ${workflow.steps.length} ${workflow.steps.length === 1 ? "step" : "steps"} in order.` });
    } catch {
      // handled by hook
    }
  }

  async function handleDuplicate() {
    try {
      const copy = await duplicate.mutateAsync(workflow.id);
      toast.success("Workflow duplicated", { description: copy.name });
    } catch {
      // handled by hook
    }
  }

  return (
    <Card className="gap-4 px-5 py-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-medium">{workflow.name}</h3>
            <WorkflowStatusBadge status={workflow.status} />
          </div>
          <p className="line-clamp-2 text-sm text-muted-foreground">{workflow.description || "No description"}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" onClick={handleRun} disabled={running || run.isPending}>
            {run.isPending || running ? <LoaderCircle className="animate-spin" /> : <Play />}
            {running ? "Running" : "Run"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${workflow.name}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={handleDuplicate}>
                <Copy /> Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => onDelete(workflow)}>
                <Trash /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <WorkflowPipeline steps={workflow.steps} agents={agents} running={running} />

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-4 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Agents</dt>
          <dd className="font-medium tabular-nums">{workflow.steps.length}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Runs</dt>
          <dd className="font-medium tabular-nums">{workflow.runCount}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last executed</dt>
          <dd className="font-medium">{workflow.lastRunAt ? timeAgo(workflow.lastRunAt) : "Never"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Created</dt>
          <dd className="font-medium">{formatDate(workflow.createdAt)}</dd>
        </div>
      </dl>
    </Card>
  );
}

export function WorkflowsView() {
  const { data: workflows, isPending, isError, refetch } = useWorkflows();
  const { data: agents = [] } = useAgents();
  const remove = useDeleteWorkflow();
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<Workflow | null>(null);

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success("Workflow deleted", { description: deleting.name });
      setDeleting(null);
    } catch {
      // handled by hook
    }
  }

  const createButton = (
    <Button onClick={() => setCreateOpen(true)} disabled={agents.length === 0}>
      <Plus /> Create workflow
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Workflows"
        description="Combine agents into multi-step pipelines. Each agent runs in its own browser session and passes its output downstream."
        actions={createButton}
      />

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : isPending || !workflows ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : workflows.length === 0 ? (
        <EmptyState
          icon={WorkflowIcon}
          title="No workflows yet"
          description="Chain steps, for example research → scrape → summarise. Each step's agent gets the previous result."
          action={createButton}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {workflows.map((w) => (
            <WorkflowCard key={w.id} workflow={w} agents={agents} onDelete={setDeleting} />
          ))}
        </div>
      )}

      <div className="mt-6 flex items-start gap-3 rounded-xl border border-dashed px-5 py-4 text-sm">
        <WorkflowIcon className="mt-0.5 size-4 shrink-0 text-primary" />
        <div>
          <p className="font-medium">Steps run in order</p>
          <p className="text-muted-foreground">
            Each step runs as its own task in its own browser and receives the previous step&apos;s result. Branching and conditions
            are supported by the API but can&apos;t be edited here yet.
          </p>
        </div>
      </div>

      <CreateWorkflowDialog open={createOpen} onOpenChange={setCreateOpen} agents={agents} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ""}”?`}
        description="The workflow definition and its run counter will be removed. Agents and past executions are not affected."
        confirmLabel="Delete workflow"
        destructive
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </>
  );
}

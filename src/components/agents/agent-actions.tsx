"use client";

import { Copy, Ellipsis, MessagesSquare, Pause, Pencil, Play, Trash } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeleteAgent, useDuplicateAgent, useSetAgentStatus } from "@/hooks/api/use-agents";
import type { Agent } from "@/types";

/** Shared agent actions with consistent toasts and navigation. */
export function useAgentActions() {
  const router = useRouter();
  const duplicate = useDuplicateAgent();
  const setStatus = useSetAgentStatus();
  const remove = useDeleteAgent();

  return {
    /** Give the agent work: opens a new chat with this agent selected. */
    run: (agent: Agent) => router.push(`/dashboard/chat?agent=${agent.id}`),
    duplicate: (agent: Agent, navigate = false) =>
      duplicate.mutate(agent.id, {
        onSuccess: (copy) => {
          toast.success("Agent duplicated", { description: `Created “${copy.name}”.` });
          if (navigate) router.push(`/dashboard/agents/${copy.id}`);
        },
      }),
    togglePause: (agent: Agent) => {
      const next = agent.status === "paused" ? "idle" : "paused";
      setStatus.mutate(
        { id: agent.id, status: next },
        {
          onSuccess: () =>
            toast.success(next === "paused" ? `${agent.name} paused` : `${agent.name} resumed`, {
              description: next === "paused" ? "Queued tasks for this agent will wait until it is resumed." : "The agent will pick up queued tasks again.",
            }),
        },
      );
    },
    remove: (agent: Agent, onDone?: () => void) =>
      remove.mutate(agent.id, {
        onSuccess: () => {
          toast.success("Agent archived", { description: `${agent.name} won't take new work. Its run history is kept.` });
          onDone?.();
        },
      }),
    pending: {
      duplicate: duplicate.isPending,
      status: setStatus.isPending,
      remove: remove.isPending,
    },
  };
}

export function DeleteAgentDialog({
  agent,
  open,
  onOpenChange,
  onDeleted,
}: {
  agent: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const actions = useAgentActions();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${agent.name}?`}
      description="The agent is archived: it disappears from your lists and can't take new work. Its tasks and run history are kept. An agent that is running something must be stopped first."
      confirmLabel="Delete agent"
      destructive
      loading={actions.pending.remove}
      onConfirm={() =>
        actions.remove(agent, () => {
          onOpenChange(false);
          onDeleted?.();
        })
      }
    />
  );
}

export function AgentActionsMenu({ agent, align = "end" }: { agent: Agent; align?: "start" | "end" }) {
  const actions = useAgentActions();
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    // Portalled menu/dialog events still bubble through React; keep them off clickable rows/cards.
    <div className="contents" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${agent.name}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-44">
          <DropdownMenuItem onSelect={() => actions.run(agent)}>
            <MessagesSquare /> Give it a task
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/dashboard/agents/${agent.id}/edit`}>
              <Pencil /> Edit
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.duplicate(agent)}>
            <Copy /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.togglePause(agent)}>
            {agent.status === "paused" ? (
              <>
                <Play /> Resume
              </>
            ) : (
              <>
                <Pause /> Pause
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteAgentDialog agent={agent} open={confirmDelete} onOpenChange={setConfirmDelete} />
    </div>
  );
}

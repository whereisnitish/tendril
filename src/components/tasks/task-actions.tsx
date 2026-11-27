"use client";

import {
  CircleCheck,
  CircleX,
  Ellipsis,
  Eye,
  MonitorPlay,
  RotateCcw,
  RotateCcwClock,
  Trash,
} from "lucide-react";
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
import { useApproveTask, useCancelTask, useDeleteTask, useRetryTask } from "@/hooks/api/use-tasks";
import type { Task } from "@/types";

export const isActive = (t: Task) => t.status === "running" || t.status === "waiting_approval";
export const isCancellable = (t: Task) => t.status === "queued" || isActive(t);
export const isRetryable = (t: Task) => t.status === "failed" || t.status === "cancelled";
export const isFinished = (t: Task) => t.status === "completed" || t.status === "failed" || t.status === "cancelled";

/** Mutations + confirmation state shared by the row menu and the details sheet. */
export function useTaskActions() {
  const router = useRouter();
  const approve = useApproveTask();
  const cancel = useCancelTask();
  const retry = useRetryTask();
  const remove = useDeleteTask();
  const [confirm, setConfirm] = useState<{ kind: "cancel" | "delete"; task: Task } | null>(null);

  const actions = {
    approve: (t: Task) =>
      approve.mutate(t.id, {
        onSuccess: () => toast.success("Approved", { description: `${t.name} will continue.` }),
      }),
    retry: (t: Task) =>
      retry.mutate(t.id, {
        onSuccess: () => toast.success("Retry queued", { description: `A new run of “${t.name}” was added to the queue.` }),
      }),
    askCancel: (t: Task) => setConfirm({ kind: "cancel", task: t }),
    askDelete: (t: Task) => setConfirm({ kind: "delete", task: t }),
    watch: (t: Task) => t.lastExecutionId && router.push(`/dashboard/history/${t.lastExecutionId}`),
  };

  const dialog = (
    <ConfirmDialog
      open={!!confirm}
      onOpenChange={(open) => !open && setConfirm(null)}
      title={confirm?.kind === "delete" ? "Delete task?" : "Cancel task?"}
      description={
        confirm?.kind === "delete"
          ? `“${confirm.task.name}” will be removed from the task list. Execution history is kept.`
          : `The agent will stop working on “${confirm?.task.name}” and its browser session will close.`
      }
      confirmLabel={confirm?.kind === "delete" ? "Delete task" : "Cancel task"}
      destructive
      loading={cancel.isPending || remove.isPending}
      onConfirm={() => {
        if (!confirm) return;
        const { task, kind } = confirm;
        const mutation = kind === "delete" ? remove : cancel;
        mutation.mutate(task.id, {
          onSuccess: () => {
            toast.success(kind === "delete" ? "Task deleted" : "Task cancelled", { description: task.name });
            setConfirm(null);
          },
        });
      }}
    />
  );

  return { actions, dialog };
}

export function TaskActionsMenu({
  task,
  actions,
  onViewDetails,
}: {
  task: Task;
  actions: ReturnType<typeof useTaskActions>["actions"];
  onViewDetails: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${task.name}`}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={onViewDetails}>
          <Eye /> View details
        </DropdownMenuItem>
        {task.lastExecutionId && (
          <DropdownMenuItem asChild>
            <Link href={`/dashboard/history/${task.lastExecutionId}`}>
              <MonitorPlay /> {isActive(task) ? "Open live run" : "View last run"}
            </Link>
          </DropdownMenuItem>
        )}
        {isFinished(task) && (
          <DropdownMenuItem asChild>
            <Link href="/dashboard/history">
              <RotateCcwClock /> Execution history
            </Link>
          </DropdownMenuItem>
        )}
        {task.status === "waiting_approval" && (
          <DropdownMenuItem onSelect={() => actions.approve(task)}>
            <CircleCheck /> Approve
          </DropdownMenuItem>
        )}
        {isRetryable(task) && (
          <DropdownMenuItem onSelect={() => actions.retry(task)}>
            <RotateCcw /> Retry
          </DropdownMenuItem>
        )}
        {isCancellable(task) && (
          <DropdownMenuItem onSelect={() => actions.askCancel(task)}>
            <CircleX /> Cancel
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => actions.askDelete(task)}>
          <Trash /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

"use client";

import { MessageSquarePlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConversations, useDeleteConversation } from "@/hooks/backend/use-chat";
import type { Conversation } from "@/lib/backend/types";
import { isRunActive } from "@/lib/backend/types";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

function StatusMark({ status }: { status: Conversation["lastStatus"] }) {
  if (!status) return null;
  const cls = isRunActive(status)
    ? status === "waiting_for_approval"
      ? "bg-warning"
      : "bg-info animate-pulse"
    : status === "failed"
      ? "bg-destructive"
      : null;
  if (!cls) return null;
  const label = status === "waiting_for_approval" ? "Waiting for you" : isRunActive(status) ? "Working" : "Failed";
  return <span className={cn("size-1.5 shrink-0 rounded-full", cls)} title={label} aria-label={label} />;
}

export function ConversationList({ activeId, onSelect, onNew }: { activeId: string | null; onSelect: (id: string) => void; onNew: () => void }) {
  const { data, isPending, isError, refetch } = useConversations();
  const del = useDeleteConversation();
  const [confirm, setConfirm] = useState<Conversation | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-2">
        <Button variant="outline" className="w-full justify-start" onClick={onNew}>
          <MessageSquarePlus /> New chat
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {isPending ? (
          <div className="space-y-2 p-1">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : isError ? (
          <button type="button" onClick={() => void refetch()} className="w-full p-3 text-left text-xs text-destructive">
            Couldn&apos;t load chats. Retry
          </button>
        ) : data.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">Your chats will appear here.</p>
        ) : (
          <ul className="space-y-0.5">
            {data.map((c) => (
              <li key={c.id} className="group/item relative">
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  aria-current={c.id === activeId ? "true" : undefined}
                  className={cn(
                    "flex w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-2 pr-8 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
                    c.id === activeId && "bg-muted",
                  )}
                >
                  <span className="flex w-full items-center gap-1.5">
                    <span className="truncate text-sm">{c.title}</span>
                    <StatusMark status={c.lastStatus} />
                  </span>
                  <span className="text-[11px] text-muted-foreground">{timeAgo(c.lastMessageAt)}</span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete “${c.title}”`}
                  className="absolute top-2 right-1.5 opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100"
                  onClick={() => setConfirm(c)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this chat?"
        description="The conversation is removed. Its tasks and run history stay in the workspace."
        confirmLabel="Delete chat"
        destructive
        onConfirm={() => {
          if (!confirm) return;
          const id = confirm.id;
          del.mutate(id, {
            onSuccess: () => {
              if (id === activeId) onNew();
              toast.success("Chat deleted");
            },
            onError: (err) => toast.error(err.message),
          });
          setConfirm(null);
        }}
      />
    </div>
  );
}

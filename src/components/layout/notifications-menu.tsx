"use client";

import { Bell, CheckCheck, CircleCheck, Info, OctagonX, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications } from "@/hooks/api/use-account";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Notification } from "@/types";

const KIND_ICON: Record<Notification["kind"], { icon: typeof Info; className: string }> = {
  info: { icon: Info, className: "text-info" },
  success: { icon: CircleCheck, className: "text-success" },
  warning: { icon: TriangleExclamationPoint, className: "text-warning" },
  error: { icon: OctagonX, className: "text-destructive" },
};

export function NotificationsMenu() {
  const [open, setOpen] = useState(false);
  const { data: notifications = [], isPending } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`} className="relative">
          <Bell />
          {unread > 0 && (
            <span className="absolute top-1 right-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground tabular-nums">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="w-[22rem] max-w-[calc(100vw-1.5rem)] gap-0 overflow-hidden p-0"
      >
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
          <div className="text-sm font-medium">Notifications</div>
          <Button variant="ghost" size="xs" disabled={!unread || markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        {/* Never taller than the space left below the bell (minus the header). */}
        <ScrollArea className="max-h-[min(24rem,calc(var(--radix-popover-content-available-height)-3.5rem))]">
          {isPending ? (
            <div className="p-6 text-center text-sm text-muted-foreground">Loading…</div>
          ) : notifications.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">You&apos;re all caught up.</div>
          ) : (
            <ul className="divide-y">
              {notifications.map((n) => {
                const { icon: Icon, className } = KIND_ICON[n.kind];
                const content = (
                  <>
                    <Icon className={cn("mt-0.5 size-4 shrink-0", className)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{n.title}</span>
                        {!n.read && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                      </div>
                      <p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground/70">{timeAgo(n.timestamp)}</p>
                    </div>
                  </>
                );
                const onClick = () => {
                  if (!n.read) markRead.mutate(n.id);
                  setOpen(false);
                };
                return (
                  <li key={n.id}>
                    {n.href ? (
                      <Link href={n.href} onClick={onClick} className={cn("flex gap-3 px-4 py-3 hover:bg-muted/50", !n.read && "bg-primary/[0.04]")}>
                        {content}
                      </Link>
                    ) : (
                      <button type="button" onClick={onClick} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-muted/50">
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

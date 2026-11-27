"use client";

import { Check, ChevronsUpDown, Settings } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;

function WorkspaceMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-700 text-xs font-semibold text-primary-foreground",
        className,
      )}
    >
      {name.charAt(0)}
    </span>
  );
}

export function WorkspaceSwitcher({ collapsed }: { collapsed?: boolean }) {
  const { session, workspaceId } = useAuth();
  const workspaces = session?.workspaces ?? [];
  const setWorkspaceId = useUiStore((s) => s.setWorkspaceId);
  const current = workspaces.find((w) => w.id === workspaceId) ?? workspaces[0];
  const name = current?.name ?? "Workspace";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex w-full items-center gap-2 rounded-lg p-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent",
          collapsed && "justify-center",
        )}
        aria-label="Switch workspace"
      >
        <WorkspaceMark name={name} />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{name}</span>
              <span className="block truncate text-xs text-muted-foreground">{current ? `${ROLE_LABEL[current.role]} · ${current.plan} plan` : "…"}</span>
            </span>
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem
            key={w.id}
            onSelect={() => {
              if (w.id === current?.id) return;
              setWorkspaceId(w.id);
              toast.success(`Switched to ${w.name}`);
            }}
          >
            <WorkspaceMark name={w.name} className="size-5 rounded-md text-[10px]" />
            <span className="flex-1 truncate">{w.name}</span>
            {w.id === current?.id && <Check className="size-4" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/dashboard/settings">
            <Settings />
            Workspace settings
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

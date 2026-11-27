"use client";

import { ChevronsUpDown, LogOut, Settings, User, Users } from "lucide-react";
import Link from "next/link";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";

export function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function UserAvatar({ name, className }: { name?: string; className?: string }) {
  return (
    <Avatar className={cn("size-7", className)}>
      <AvatarFallback className="bg-gradient-to-br from-zinc-600 to-zinc-800 text-[11px] font-medium text-zinc-100">
        {name ? initials(name) : "…"}
      </AvatarFallback>
    </Avatar>
  );
}

/**
 * Account dropdown. `variant="sidebar"` renders the full-width profile row at
 * the bottom of the sidebar; `variant="avatar"` renders the top-bar avatar.
 */
export function UserMenu({ variant = "avatar", collapsed }: { variant?: "avatar" | "sidebar"; collapsed?: boolean }) {
  const { session, signOut } = useAuth();
  const me = session ? { name: session.user.fullName, email: session.user.email } : undefined;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Account menu"
          className={cn(
            "flex items-center gap-2 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
            variant === "sidebar" && "w-full p-1.5 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
            variant === "sidebar" && collapsed && "justify-center",
            variant === "avatar" && "rounded-full",
          )}
        >
          <UserAvatar name={me?.name} />
          {variant === "sidebar" && !collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{me?.name ?? "Loading…"}</span>
                <span className="block truncate text-xs text-muted-foreground">{me?.email}</span>
              </span>
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align={variant === "sidebar" ? "start" : "end"} side={variant === "sidebar" ? "top" : "bottom"} className="w-60">
          <DropdownMenuLabel className="font-normal">
            <div className="text-sm font-medium">{me?.name}</div>
            <div className="text-xs text-muted-foreground">{me?.email}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link href="/dashboard/settings/profile">
                <User /> Profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/dashboard/settings">
                <Settings /> Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/dashboard/settings/team">
                <Users /> Team
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void signOut()}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

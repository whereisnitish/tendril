"use client";

import { BookOpen, CircleQuestionMark, Keyboard, LifeBuoy, Menu, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, Suspense, useState } from "react";
import { toast } from "sonner";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgents } from "@/hooks/api/use-agents";
import { useUiStore } from "@/stores/ui-store";
import { SEGMENT_LABELS } from "./nav-config";
import { NotificationsMenu } from "./notifications-menu";
import { UserMenu } from "./user-menu";

function useCrumbs() {
  const pathname = usePathname();
  const { data: agents } = useAgents();
  const parts = pathname.split("/").filter(Boolean);
  return parts.map((part, i) => {
    const href = "/" + parts.slice(0, i + 1).join("/");
    const parent = parts[i - 1];
    let label = SEGMENT_LABELS[part];
    if (!label) {
      if (parent === "agents") label = agents?.find((a) => a.id === part)?.name ?? "Agent";
      else if (parent === "sessions") label = `Session ${part.slice(-6)}`;
      else if (parent === "history") label = `Run ${part.slice(-6)}`;
      else label = part;
    }
    return { href, label };
  });
}

function Crumbs() {
  const crumbs = useCrumbs();
  const last = crumbs[crumbs.length - 1];
  return (
    <>
      {/* Mobile: current page title only */}
      <span className="truncate text-sm font-medium md:hidden">{last?.label}</span>
      <Breadcrumb className="hidden min-w-0 md:block">
        <BreadcrumbList className="flex-nowrap">
          {crumbs.map((c, i) => (
            <Fragment key={c.href}>
              {i > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem className="min-w-0">
                {i === crumbs.length - 1 ? (
                  <BreadcrumbPage className="truncate font-medium">{c.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={c.href} className="truncate">
                      {c.label}
                    </Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </>
  );
}

const SHORTCUTS = [
  { keys: "⌘ K", label: "Open search and commands" },
  { keys: "Esc", label: "Close dialogs and menus" },
];

function HelpMenu() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Help">
            <CircleQuestionMark />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => toast.info("Documentation", { description: "Docs will be linked here once the public docs site is live." })}>
            <BookOpen /> Documentation
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
            <Keyboard /> Keyboard shortcuts
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => toast.success("Support request started", { description: "In production this opens a support conversation." })}>
            <LifeBuoy /> Contact support
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Move faster around the workspace.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y text-sm">
            {SHORTCUTS.map((s) => (
              <li key={s.keys} className="flex items-center justify-between py-2">
                <span className="text-muted-foreground">{s.label}</span>
                <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{s.keys}</kbd>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Topbar() {
  const setMobileNavOpen = useUiStore((s) => s.setMobileNavOpen);
  const setCommandOpen = useUiStore((s) => s.setCommandOpen);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-md sm:px-6">
      <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation">
        <Menu />
      </Button>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Suspense fallback={<Skeleton className="h-4 w-40" />}>
          <Crumbs />
        </Suspense>
      </div>
      <button
        type="button"
        onClick={() => setCommandOpen(true)}
        className="hidden h-8 w-64 items-center gap-2 rounded-lg border bg-muted/40 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted md:flex"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">Search…</span>
        <kbd className="rounded border bg-background px-1.5 font-mono text-[10px]">⌘K</kbd>
      </button>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setCommandOpen(true)} aria-label="Search">
          <Search />
        </Button>
        <NotificationsMenu />
        <HelpMenu />
        <div className="ml-1">
          <UserMenu variant="avatar" />
        </div>
      </div>
    </header>
  );
}

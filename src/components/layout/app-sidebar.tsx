"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { StatusDot } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOverviewStats } from "@/hooks/api/use-analytics";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";
import { isNavItemActive, NAV_SECTIONS, type NavItem } from "./nav-config";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

function NavLink({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-sidebar-foreground/70 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        active && "bg-sidebar-accent font-medium text-sidebar-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      {active && <span className="absolute top-1.5 bottom-1.5 -left-2 w-0.5 rounded-full bg-primary" aria-hidden />}
      <Icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-sidebar-foreground/55 group-hover:text-sidebar-foreground/80")} />
      {!collapsed && <span className="truncate">{item.title}</span>}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.title}</TooltipContent>
    </Tooltip>
  );
}

function NavSections({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <>
      {NAV_SECTIONS.map((section) => (
        <div key={section.label} className="space-y-0.5">
          {collapsed ? (
            <div className="mx-auto my-2 h-px w-6 bg-sidebar-border first:hidden" />
          ) : (
            <div className="px-2 pt-4 pb-1.5 text-[11px] font-medium tracking-wider text-sidebar-foreground/40 uppercase">{section.label}</div>
          )}
          {section.items.map((item) => (
            <NavLink key={item.href} item={item} active={isNavItemActive(item, pathname)} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </>
  );
}

function NavSectionsFallback({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="space-y-2 pt-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <Skeleton key={i} className={cn("h-6", collapsed ? "mx-auto w-6" : "w-full")} />
      ))}
    </div>
  );
}

function LiveSessionsPill({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { data } = useOverviewStats();
  const live = data?.liveSessions ?? 0;
  if (collapsed) return null;
  return (
    <Link
      href="/dashboard/sessions"
      onClick={onNavigate}
      className="mb-2 flex items-center gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent/50 px-2.5 py-2 text-xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent"
    >
      <StatusDot meta={{ tone: live > 0 ? "success" : "neutral", pulse: live > 0 }} />
      <span className="flex-1">
        <span className="font-medium text-sidebar-foreground tabular-nums">{live}</span> browser session{live === 1 ? "" : "s"} live
      </span>
    </Link>
  );
}

function SidebarBody({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className={cn("p-2", collapsed && "px-1.5")}>
        <WorkspaceSwitcher collapsed={collapsed} />
      </div>
      <nav aria-label="Main" className={cn("scrollbar-thin flex-1 overflow-y-auto px-3 pb-4", collapsed && "px-2")}>
        <Suspense fallback={<NavSectionsFallback collapsed={collapsed} />}>
          <NavSections collapsed={collapsed} onNavigate={onNavigate} />
        </Suspense>
      </nav>
      <div className={cn("border-t border-sidebar-border p-2", collapsed && "px-1.5")}>
        <LiveSessionsPill collapsed={collapsed} onNavigate={onNavigate} />
        <UserMenu variant="sidebar" collapsed={collapsed} />
      </div>
    </div>
  );
}

/** Desktop sidebar (lg and up). Collapses to an icon rail with tooltips. */
export function AppSidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggle = useUiStore((s) => s.toggleSidebar);
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out lg:flex",
        collapsed ? "w-[60px]" : "w-60",
      )}
    >
      <SidebarBody collapsed={collapsed} />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-xs"
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="absolute top-14 -right-3 z-10 rounded-full bg-sidebar shadow-sm"
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</TooltipContent>
      </Tooltip>
    </aside>
  );
}

/** Slide-over navigation for tablet and mobile. */
export function MobileSidebar() {
  const open = useUiStore((s) => s.mobileNavOpen);
  const setOpen = useUiStore((s) => s.setMobileNavOpen);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="left" className="w-72 bg-sidebar p-0 text-sidebar-foreground" showCloseButton={false}>
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SheetDescription className="sr-only">Main navigation</SheetDescription>
        <SidebarBody collapsed={false} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}

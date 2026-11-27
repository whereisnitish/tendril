"use client";

import { Bell, Gauge, Settings, Shield, User, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const ITEMS: { title: string; href: string; icon: LucideIcon }[] = [
  { title: "General", href: "/dashboard/settings", icon: Settings },
  { title: "Profile", href: "/dashboard/settings/profile", icon: User },
  { title: "Team & Members", href: "/dashboard/settings/team", icon: Users },
  { title: "Notifications", href: "/dashboard/settings/notifications", icon: Bell },
  { title: "Security", href: "/dashboard/settings/security", icon: Shield },
  { title: "Usage limits", href: "/dashboard/settings/usage", icon: Gauge },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="scrollbar-thin -mx-4 overflow-x-auto px-4 lg:mx-0 lg:overflow-visible lg:px-0">
      <ul className="flex gap-1 border-b pb-2 lg:flex-col lg:border-b-0 lg:pb-0">
        {ITEMS.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center gap-2 rounded-md px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  active && "bg-muted font-medium text-foreground",
                )}
              >
                <Icon className={cn("size-4", active ? "text-primary" : "text-muted-foreground/70")} />
                {item.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function SettingsNavFallback() {
  return (
    <div className="flex gap-2 lg:flex-col">
      {ITEMS.map((i) => (
        <Skeleton key={i.href} className="h-8 w-28 lg:w-full" />
      ))}
    </div>
  );
}

"use client";

import type { ReactNode } from "react";
import { AuthProvider } from "@/components/auth/auth-provider";
import { useRealtimeSync } from "@/hooks/use-realtime-sync";
import { AppSidebar, MobileSidebar } from "./app-sidebar";
import { CommandMenu } from "./command-menu";
import { Topbar } from "./topbar";

export function DashboardShell({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <Shell>{children}</Shell>
    </AuthProvider>
  );
}

function Shell({ children }: { children: ReactNode }) {
  useRealtimeSync();
  return (
    <div className="flex min-h-svh">
      <AppSidebar />
      <MobileSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="flex-1">{children}</main>
      </div>
      <CommandMenu />
    </div>
  );
}


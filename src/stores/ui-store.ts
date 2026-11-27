"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

interface UiState {
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  commandOpen: boolean;
  workspaceId: string;
  agentsView: "grid" | "list";
  toggleSidebar: () => void;
  setMobileNavOpen: (open: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setWorkspaceId: (id: string) => void;
  setAgentsView: (view: "grid" | "list") => void;
}

/** No-op storage used during server rendering. */
const serverStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

/**
 * Client-only UI preferences. Persisted to localStorage; hydration is skipped
 * on the server and triggered from <Providers> to avoid hydration mismatches.
 */
export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      commandOpen: false,
      workspaceId: "",
      agentsView: "grid",
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      setWorkspaceId: (workspaceId) => set({ workspaceId }),
      setAgentsView: (agentsView) => set({ agentsView }),
    }),
    {
      name: "agentline.ui",
      storage: createJSONStorage(() => (typeof window === "undefined" ? serverStorage : window.localStorage)),
      skipHydration: true,
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed, workspaceId: s.workspaceId, agentsView: s.agentsView }),
    },
  ),
);

"use client";

import { useCallback, useMemo } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { backendEnabled, type BackendRequest } from "@/lib/backend/client";
import { call, currentToken } from "@/lib/backend/session";

/**
 * Authenticated access to the FastAPI backend for the signed-in user, scoped to
 * the selected workspace. `ready` is false while the session loads.
 */
export function useBackend() {
  const { session, workspaceId } = useAuth();
  const ready = backendEnabled && !!session && !!workspaceId;
  const request = useCallback(<T,>(path: string, init: BackendRequest = {}) => call<T>(path, init), []);
  /** Current access token (for WebSocket auth frames). */
  const getToken = useCallback(() => currentToken(), []);
  return useMemo(() => ({ ready, workspaceId: workspaceId ?? undefined, request, getToken }), [ready, workspaceId, request, getToken]);
}

export const backendKeys = {
  all: (ws: string | undefined) => ["backend", ws] as const,
  agents: (ws: string | undefined) => ["backend", ws, "agents"] as const,
  providers: ["backend", "providers"] as const,
  credentials: (ws: string | undefined) => ["backend", ws, "credentials"] as const,
  conversations: (ws: string | undefined) => ["backend", ws, "conversations"] as const,
  conversation: (ws: string | undefined, id: string) => ["backend", ws, "conversations", id] as const,
  events: (ws: string | undefined, executionId: string) => ["backend", ws, "events", executionId] as const,
};

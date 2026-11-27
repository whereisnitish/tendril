"use client";

import { useAppQuery } from "./use-app-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ExecutionQuery, SessionAction } from "@/lib/api/types";
import { qk } from "@/lib/query-keys";
import { toastError } from "./utils";

export function useSessions() {
  return useAppQuery({ queryKey: qk.sessions.list, queryFn: () => api.sessions.list() });
}

/** Refreshed by the workspace event stream (see use-realtime-sync). */
export function useSession(id: string) {
  return useAppQuery({ queryKey: qk.sessions.detail(id), queryFn: () => api.sessions.get(id), retry: false });
}

export function useSessionControl(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: SessionAction) => api.sessions.control(id, action),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sessions.detail(id) });
      void qc.invalidateQueries({ queryKey: qk.tasks.all });
      void qc.invalidateQueries({ queryKey: qk.sessions.list });
    },
    onError: toastError,
  });
}

export function useExecutions(query: ExecutionQuery = {}) {
  return useAppQuery({ queryKey: qk.executions.list(query), queryFn: () => api.executions.list(query) });
}

export function useExecution(id: string) {
  return useAppQuery({ queryKey: qk.executions.detail(id), queryFn: () => api.executions.get(id), retry: false, enabled: Boolean(id) });
}

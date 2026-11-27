"use client";

import { useAppQuery } from "./use-app-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import type { AgentInput, AgentStatus } from "@/types";
import { toastError } from "./utils";

export function useAgents() {
  return useAppQuery({ queryKey: qk.agents.all, queryFn: () => api.agents.list() });
}

export function useAgent(id: string) {
  return useAppQuery({ queryKey: qk.agents.detail(id), queryFn: () => api.agents.get(id), retry: false });
}

function useInvalidateAgents() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: qk.agents.all });
    void qc.invalidateQueries({ queryKey: qk.analytics.overview });
    void qc.invalidateQueries({ queryKey: qk.activity.all });
  };
}

export function useCreateAgent() {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (input: AgentInput) => api.agents.create(input),
    onSuccess: invalidate,
    onError: toastError,
  });
}

export function useUpdateAgent() {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<AgentInput> }) => api.agents.update(id, input),
    onSuccess: invalidate,
    onError: toastError,
  });
}

export function useDuplicateAgent() {
  const invalidate = useInvalidateAgents();
  return useMutation({ mutationFn: (id: string) => api.agents.duplicate(id), onSuccess: invalidate, onError: toastError });
}

export function useSetAgentStatus() {
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: AgentStatus }) => api.agents.setStatus(id, status),
    onSuccess: invalidate,
    onError: toastError,
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  const invalidate = useInvalidateAgents();
  return useMutation({
    mutationFn: (id: string) => api.agents.remove(id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: qk.agents.detail(id) });
      invalidate();
      void qc.invalidateQueries({ queryKey: qk.tasks.all });
    },
    onError: toastError,
  });
}

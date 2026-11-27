"use client";

import { useAppQuery } from "./use-app-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import type { WorkflowInput } from "@/types";
import { toastError } from "./utils";

export function useWorkflows() {
  return useAppQuery({ queryKey: qk.workflows.all, queryFn: () => api.workflows.list() });
}

function useWorkflowMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.workflows.all }),
    onError: toastError,
  });
}

export const useCreateWorkflow = () => useWorkflowMutation((input: WorkflowInput) => api.workflows.create(input));
export const useDuplicateWorkflow = () => useWorkflowMutation((id: string) => api.workflows.duplicate(id));
export const useRunWorkflow = () => useWorkflowMutation((id: string) => api.workflows.run(id));
export const useDeleteWorkflow = () => useWorkflowMutation((id: string) => api.workflows.remove(id));

"use client";

import { useAppQuery } from "./use-app-query";
import { keepPreviousData, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import type { TaskInput, TaskQuery } from "@/types";
import { toastError } from "./utils";

export function useTasks(query: TaskQuery = {}) {
  return useAppQuery({
    queryKey: qk.tasks.list(query),
    queryFn: () => api.tasks.list(query),
    placeholderData: keepPreviousData,
  });
}

export function useTask(id: string) {
  return useAppQuery({ queryKey: qk.tasks.detail(id), queryFn: () => api.tasks.get(id), retry: false, enabled: Boolean(id) });
}

function useTaskMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.tasks.all });
      void qc.invalidateQueries({ queryKey: qk.sessions.all });
      void qc.invalidateQueries({ queryKey: qk.analytics.overview });
    },
    onError: toastError,
  });
}

export const useCreateTask = () => useTaskMutation((input: TaskInput) => api.tasks.create(input));
export const useCancelTask = () => useTaskMutation((id: string) => api.tasks.cancel(id));
export const useRetryTask = () => useTaskMutation((id: string) => api.tasks.retry(id));
export const useRunTask = () => useTaskMutation((id: string) => api.tasks.run(id));
export const useRejectTask = () => useTaskMutation((id: string) => api.tasks.reject(id));
export const useApproveTask = () => useTaskMutation((id: string) => api.tasks.approve(id));
export const useDeleteTask = () => useTaskMutation((id: string) => api.tasks.remove(id));

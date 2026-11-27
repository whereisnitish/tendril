"use client";

import { useAppQuery } from "./use-app-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import type { CredentialInput } from "@/types";
import { toastError } from "./utils";

export function useCredentials() {
  return useAppQuery({ queryKey: qk.credentials.all, queryFn: () => api.credentials.list() });
}

export function useIntegrations() {
  return useAppQuery({ queryKey: qk.integrations.all, queryFn: () => api.integrations.list() });
}

function useCredentialMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.credentials.all });
      void qc.invalidateQueries({ queryKey: qk.integrations.all });
      void qc.invalidateQueries({ queryKey: qk.agents.all });
    },
    onError: toastError,
  });
}

export const useCreateCredential = () =>
  useCredentialMutation((input: CredentialInput) => api.credentials.create(input));
export const useUpdateCredential = () =>
  useCredentialMutation(({ id, input }: { id: string; input: Partial<CredentialInput> }) =>
    api.credentials.update(id, input),
  );
export const useDeleteCredential = () => useCredentialMutation((id: string) => api.credentials.remove(id));
export const useTestCredential = () => useCredentialMutation((id: string) => api.credentials.test(id));

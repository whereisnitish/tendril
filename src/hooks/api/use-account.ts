"use client";

import { useAppQuery } from "./use-app-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import { sessionQueryKey } from "@/components/auth/auth-provider";
import type { Role, TeamMember, WorkspaceSettingsPatch } from "@/types";
import { toastError } from "./utils";

export function useMe() {
  return useAppQuery({ queryKey: qk.account.me, queryFn: () => api.account.me(), staleTime: Infinity });
}

export function useWorkspaces() {
  return useAppQuery({ queryKey: qk.account.workspaces, queryFn: () => api.account.workspaces(), staleTime: Infinity });
}

export function useNotifications() {
  return useAppQuery({ queryKey: qk.notifications.all, queryFn: () => api.notifications.list() });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.notifications.markRead(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.notifications.all }),
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.notifications.all }),
  });
}

export function useTeam() {
  return useAppQuery({ queryKey: qk.team.all, queryFn: () => api.team.list() });
}

function useTeamMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.team.all }),
    onError: toastError,
  });
}

export const useInviteMember = () =>
  useTeamMutation(({ email, role }: { email: string; role: Role }) => api.team.invite(email, role));
export const useUpdateMemberRole = () =>
  useTeamMutation(({ id, role }: { id: string; role: Role }) => api.team.updateRole(id, role));
export const useRemoveMember = () => useTeamMutation((member: Pick<TeamMember, "id" | "status">) => api.team.remove(member));

export function useSettings() {
  return useAppQuery({ queryKey: qk.settings.all, queryFn: () => api.settings.get() });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: WorkspaceSettingsPatch) => api.settings.update(patch),
    onSuccess: (data, patch) => {
      qc.setQueryData(qk.settings.all, data);
      // A renamed workspace shows up in the session's workspace list.
      if (patch.workspaceName !== undefined || patch.workspaceSlug !== undefined) void qc.invalidateQueries({ queryKey: sessionQueryKey });
    },
    onError: toastError,
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name?: string; emailNotifications?: boolean }) => api.account.updateProfile(input),
    onSuccess: (me) => {
      qc.setQueryData(qk.account.me, me);
      void qc.invalidateQueries({ queryKey: sessionQueryKey });
    },
    onError: toastError,
  });
}

export function useChangePassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { currentPassword?: string; newPassword: string }) => api.account.changePassword(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.account.me }),
  });
}

export function useMfaStatus() {
  return useAppQuery({ queryKey: qk.account.mfa, queryFn: () => api.account.mfaStatus() });
}

/** After 2FA changes: refresh its status and the profile (`mfaEnabled`). */
function useMfaMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.account.mfa });
      void qc.invalidateQueries({ queryKey: qk.account.me });
    },
  });
}

export const useMfaSetup = () => useMutation({ mutationFn: () => api.account.mfaSetup() });
export const useMfaEnable = () => useMfaMutation((code: string) => api.account.mfaEnable(code));
export const useMfaDisable = () => useMfaMutation((input: { password?: string; code: string }) => api.account.mfaDisable(input));
export const useMfaRegenerateCodes = () => useMfaMutation((code: string) => api.account.mfaRegenerateRecoveryCodes(code));

export function useConnectedAccounts() {
  return useAppQuery({ queryKey: qk.account.identities, queryFn: () => api.account.identities() });
}

export function useUnlinkAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.account.unlinkIdentity(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.account.identities }),
  });
}

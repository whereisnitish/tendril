"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BackendAgent,
  Conversation,
  ConversationDetail,
  ControlAction,
  Credential,
  KeptBrowser,
  LiveView,
  Page,
  Provider,
  RunEvent,
  Turn,
} from "@/lib/backend/types";
import { isRunActive } from "@/lib/backend/types";
import { backendKeys, useBackend } from "./use-backend";

export function useBackendAgents() {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({
    queryKey: backendKeys.agents(workspaceId),
    queryFn: async () => (await request<Page<BackendAgent>>("/agents", { query: { pageSize: 100, sort: "name" } })).items,
    enabled: ready,
  });
}

export function useProviders() {
  const { ready, request } = useBackend();
  return useQuery({ queryKey: backendKeys.providers, queryFn: () => request<Provider[]>("/integrations/providers"), enabled: ready, staleTime: Infinity });
}

export function useCredentials() {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({ queryKey: backendKeys.credentials(workspaceId), queryFn: () => request<Credential[]>("/api-keys"), enabled: ready });
}

export function useConversations() {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({
    queryKey: backendKeys.conversations(workspaceId),
    queryFn: async () => (await request<Page<Conversation>>("/conversations", { query: { pageSize: 50 } })).items,
    enabled: ready,
  });
}

export function useConversation(id: string | null) {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({
    queryKey: backendKeys.conversation(workspaceId, id ?? "none"),
    queryFn: () => request<ConversationDetail>(`/conversations/${id}`),
    enabled: ready && !!id,
    // Live progress arrives over the WebSocket; this slow poll is only a safety net.
    // While the browser is kept open, poll now and then to notice when it closes.
    refetchInterval: (q) =>
      isRunActive(q.state.data?.turns.at(-1)?.execution?.status) ? 10_000 : q.state.data?.browser ? 30_000 : false,
  });
}

/** Persisted events of a finished run (live runs stream over the WebSocket instead). */
export function useRunEvents(executionId: string, enabled: boolean) {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({
    queryKey: backendKeys.events(workspaceId, executionId),
    queryFn: () => request<RunEvent[]>(`/executions/${executionId}/events`, { query: { limit: 500 } }),
    enabled: ready && enabled,
    staleTime: Infinity,
  });
}

export function useCreateConversation() {
  const { workspaceId, request } = useBackend();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { agentId?: string | null }) => request<Conversation>("/conversations", { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: backendKeys.conversations(workspaceId) }),
  });
}

export function useDeleteConversation() {
  const { workspaceId, request } = useBackend();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: backendKeys.conversations(workspaceId) }),
  });
}

export function useUpdateConversation() {
  const { workspaceId, request } = useBackend();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; agentId?: string | null; title?: string }) =>
      request<Conversation>(`/conversations/${id}`, { method: "PATCH", body }),
    onSuccess: (conv) => {
      void qc.invalidateQueries({ queryKey: backendKeys.conversations(workspaceId) });
      void qc.invalidateQueries({ queryKey: backendKeys.conversation(workspaceId, conv.id) });
    },
  });
}

export function useSendMessage() {
  const { workspaceId, request } = useBackend();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, content, agentId, idempotencyKey }: { conversationId: string; content: string; agentId?: string; idempotencyKey: string }) =>
      request<Turn>(`/conversations/${conversationId}/messages`, { body: { content, agentId }, idempotencyKey }),
    onSuccess: (turn, { conversationId }) => {
      // Show the new turn right away, then reconcile.
      qc.setQueryData<ConversationDetail>(backendKeys.conversation(workspaceId, conversationId), (prev) =>
        prev && !prev.turns.some((t) => t.id === turn.id) ? { ...prev, turns: [...prev.turns, turn], lastStatus: turn.execution?.status ?? null } : prev,
      );
      void qc.invalidateQueries({ queryKey: backendKeys.conversation(workspaceId, conversationId) });
      void qc.invalidateQueries({ queryKey: backendKeys.conversations(workspaceId) });
    },
  });
}

export function useRunControl() {
  const { request } = useBackend();
  return useMutation({
    mutationFn: ({ executionId, action, reason }: { executionId: string; action: ControlAction; reason?: string }) =>
      request<{ accepted: boolean; status: string; applied: boolean }>(`/executions/${executionId}/control`, { body: { action, reason } }),
  });
}

/** Take control of / hand back / keep alive / close the chat's kept browser. */
export function useKeptBrowserAction() {
  const qc = useQueryClient();
  const { request, workspaceId } = useBackend();
  return useMutation({
    mutationFn: ({ conversationId, action }: { conversationId: string; action: "take-control" | "hand-back" | "keep-alive" | "close" }) =>
      request<KeptBrowser | undefined>(`/conversations/${conversationId}/browser/${action}`, { body: {} }),
    onSuccess: (_data, { conversationId, action }) => {
      if (action !== "keep-alive") void qc.invalidateQueries({ queryKey: backendKeys.conversation(workspaceId, conversationId) });
    },
  });
}

export function useRequestLiveView() {
  const { request } = useBackend();
  return (sessionId: string, mode: "view" | "control") => request<LiveView>(`/browser-sessions/${sessionId}/live-view`, { body: { mode } });
}

export function useSignedArtifactUrl(artifactId: string | null) {
  const { ready, workspaceId, request } = useBackend();
  return useQuery({
    queryKey: ["backend", workspaceId, "artifact-url", artifactId],
    queryFn: () => request<{ url: string; expiresAt: string }>(`/artifacts/${artifactId}/signed-url`, { body: {} }),
    enabled: ready && !!artifactId,
    // Signed URLs are short-lived; refresh before they expire.
    staleTime: 4 * 60_000,
  });
}

export function useCreateAgentWithKey() {
  const { workspaceId, request } = useBackend();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description: string;
      provider: string;
      model: string;
      credentialId?: string;
      apiKey?: string;
      baseUrl?: string;
    }) => {
      let credentialId = input.credentialId;
      if (!credentialId) {
        const cred = await request<Credential>("/api-keys", {
          body: {
            provider: input.provider,
            name: `${input.provider} key`,
            apiKey: input.apiKey || undefined,
            baseUrl: input.baseUrl || undefined,
            defaultModel: input.model,
            isDefault: true,
            testConnection: true,
          },
        });
        if (cred.status === "invalid") {
          // Don't leave a key that doesn't work behind.
          await request<void>(`/api-keys/${cred.id}`, { method: "DELETE" }).catch(() => undefined);
          throw new Error(cred.lastError ? `The provider rejected this key: ${cred.lastError}` : "The provider rejected this key. Check it and try again.");
        }
        credentialId = cred.id;
      }
      return request<BackendAgent>("/agents", {
        body: {
          name: input.name,
          description: input.description,
          icon: "globe",
          color: "violet",
          llm: { provider: input.provider, model: input.model, credentialId },
        },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: backendKeys.agents(workspaceId) });
      void qc.invalidateQueries({ queryKey: backendKeys.credentials(workspaceId) });
    },
  });
}

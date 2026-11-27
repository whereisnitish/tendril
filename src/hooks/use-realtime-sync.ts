"use client";

import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { useAuth } from "@/components/auth/auth-provider";
import { config } from "@/lib/config";
import { currentToken } from "@/lib/backend/session";
import { qk } from "@/lib/query-keys";

/**
 * Keeps the dashboard current: subscribes to the backend's workspace event
 * stream (`/ws/workspace`: execution lifecycle events) and invalidates the
 * queries those events affect. Reconnects with backoff.
 */
export function useRealtimeSync() {
  const qc = useQueryClient();
  const { workspaceId, session } = useAuth();
  const signedIn = !!session;

  useEffect(() => {
    if (!signedIn || !workspaceId || !config.wsUrl) return;
    const pending = new Map<string, QueryKey>();
    let scheduled = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let closed = false;

    const invalidate = (...keys: QueryKey[]) => {
      keys.forEach((k) => pending.set(JSON.stringify(k), k));
      if (scheduled) return;
      scheduled = true;
      // Coalesce bursts (a run emits several lifecycle events in quick succession).
      setTimeout(() => {
        scheduled = false;
        pending.forEach((key) => void qc.invalidateQueries({ queryKey: key }));
        pending.clear();
      }, 300);
    };

    const onEvent = (event: string, data: Record<string, unknown>) => {
      invalidate(qk.tasks.all, qk.executions.all, qk.sessions.all, qk.analytics.overview, qk.activity.all, qk.agents.all, qk.workflows.all);
      if (event === "execution.waiting_for_approval" || event === "execution.failed") {
        invalidate(qk.notifications.all);
        if (event === "execution.waiting_for_approval") toast.warning("A task needs your approval", { description: typeof data.reason === "string" ? data.reason : undefined });
      }
    };

    const connect = () => {
      const token = currentToken();
      if (!token) {
        timer = setTimeout(connect, 2000);
        return;
      }
      ws = new WebSocket(`${config.wsUrl.replace(/\/$/, "")}/workspace`);
      ws.onopen = () => ws?.send(JSON.stringify({ type: "auth", token, workspaceId }));
      ws.onmessage = (msg) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        if (data.type === "ready") attempts = 0;
        else if (data.type === "ping") ws?.send(JSON.stringify({ type: "pong" }));
        else if (typeof data.event === "string") onEvent(data.event, (data.data as Record<string, unknown>) ?? {});
      };
      ws.onclose = () => {
        if (closed) return;
        attempts += 1;
        timer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempts, 5), 30_000));
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close(1000);
    };
  }, [qc, signedIn, workspaceId]);
}

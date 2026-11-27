"use client";

import { useEffect, useRef, useState } from "react";
import { config } from "@/lib/config";
import type { RunEvent } from "@/lib/backend/types";
import { useBackend } from "./use-backend";

const TERMINAL = new Set(["execution.completed", "execution.failed", "execution.cancelled"]);

export type StreamState = "connecting" | "live" | "reconnecting" | "closed";

/**
 * Live events of one execution over `/ws/executions/{id}`.
 *
 * Protocol (backend/app/websocket/manager.py): first frame authenticates and
 * says how far we've read (`lastSeq`); the server replays newer events, then
 * streams live ones. On a drop we reconnect with the last seq we saw, so
 * nothing is missed or duplicated. Closes for good after a terminal event.
 */
export function useRunStream(executionId: string | null, { onTerminal }: { onTerminal?: (event: RunEvent) => void } = {}) {
  const { ready, getToken } = useBackend();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [state, setState] = useState<StreamState>("connecting");
  const onTerminalRef = useRef(onTerminal);
  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    if (!executionId || !ready || !config.wsUrl) return;
    let lastSeq = 0;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let done = false;
    let buffer: RunEvent[] = [];
    let flush: number | null = null;

    // Batch bursts (e.g. replay of a long run) into one render.
    const push = (ev: RunEvent) => {
      buffer.push(ev);
      flush ??= requestAnimationFrame(() => {
        const batch = buffer;
        buffer = [];
        flush = null;
        setEvents((prev) => [...prev, ...batch]);
      });
    };

    const connect = () => {
      const token = getToken();
      if (!token) {
        timer = setTimeout(connect, 2000);
        return;
      }
      ws = new WebSocket(`${config.wsUrl.replace(/\/$/, "")}/executions/${executionId}`);
      ws.onopen = () => ws?.send(JSON.stringify({ type: "auth", token, lastSeq }));
      ws.onmessage = (msg) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        if (data.type === "ready") {
          attempts = 0;
          setState("live");
          return;
        }
        if (data.type === "ping") {
          ws?.send(JSON.stringify({ type: "pong" }));
          return;
        }
        if (typeof data.event !== "string" || typeof data.seq !== "number" || data.seq <= lastSeq) return;
        const ev = data as unknown as RunEvent;
        lastSeq = ev.seq;
        push(ev);
        if (TERMINAL.has(ev.event)) {
          done = true;
          setState("closed");
          onTerminalRef.current?.(ev);
          ws?.close(1000);
        }
      };
      ws.onclose = (e) => {
        if (done) return;
        // 4401/4403/4404: auth or access problem. Retry a few times (the token may have just rotated).
        attempts += 1;
        if (attempts > 8 || (e.code >= 4400 && e.code < 4500 && attempts > 3)) {
          setState("closed");
          return;
        }
        setState("reconnecting");
        timer = setTimeout(connect, Math.min(1000 * 2 ** (attempts - 1), 10_000));
      };
    };

    connect();
    return () => {
      done = true;
      if (timer) clearTimeout(timer);
      if (flush !== null) cancelAnimationFrame(flush);
      ws?.close(1000);
      setEvents([]);
      setState("connecting");
    };
  }, [executionId, ready, getToken]);

  return { events, state };
}

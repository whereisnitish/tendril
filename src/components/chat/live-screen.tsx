"use client";

import { LoaderCircle, MonitorOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRequestLiveView } from "@/hooks/backend/use-chat";
import { BackendError } from "@/lib/backend/client";
import { cn } from "@/lib/utils";

type ScreenState = "connecting" | "connected" | "reconnecting" | "unavailable";

/**
 * The agent's real browser, streamed over noVNC. Each connection uses a fresh
 * single-use token (valid 60 s) from the API; the live-proxy checks it before
 * the VNC handshake. `control` mode only works during a human takeover.
 */
export function LiveScreen({ sessionId, mode, className }: { sessionId: string; mode: "view" | "control"; className?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const requestLiveView = useRequestLiveView();
  const requestRef = useRef(requestLiveView);
  useEffect(() => {
    requestRef.current = requestLiveView;
  }, [requestLiveView]);
  const [state, setState] = useState<ScreenState>("connecting");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const target = container.current;
    if (!target) return;
    let disposed = false;
    let rfb: import("@novnc/novnc").default | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const connect = async () => {
      try {
        const [{ default: RFB }, live] = await Promise.all([import("@novnc/novnc"), requestRef.current(sessionId, mode)]);
        if (disposed) return;
        target.replaceChildren();
        rfb = new RFB(target, live.url, { shared: true });
        rfb.viewOnly = mode === "view";
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.focusOnClick = mode === "control";
        rfb.background = "transparent";
        rfb.qualityLevel = 7;
        rfb.addEventListener("connect", () => {
          attempts = 0;
          setState("connected");
          setMessage(null);
          if (mode === "control") rfb?.focus();
        });
        rfb.addEventListener("disconnect", () => {
          rfb = null;
          if (!disposed) retry();
        });
      } catch (err) {
        if (disposed) return;
        // 409: the session ended (or is headless); 403: control without takeover. Don't hammer.
        if (err instanceof BackendError && (err.status === 409 || err.status === 403 || err.status === 404)) {
          setState("unavailable");
          setMessage(err.message);
          return;
        }
        retry();
      }
    };

    const retry = () => {
      attempts += 1;
      if (attempts > 6) {
        setState("unavailable");
        setMessage("Lost the connection to the browser.");
        return;
      }
      setState("reconnecting");
      timer = setTimeout(() => void connect(), Math.min(800 * attempts, 4000));
    };

    // The parent keys this component by session + mode, so state starts fresh per connection target.
    void connect();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      rfb?.disconnect();
      target.replaceChildren();
    };
  }, [sessionId, mode]);

  return (
    <div className={cn("relative size-full overflow-hidden bg-black", className)}>
      <div
        ref={container}
        className={cn("size-full [&_canvas]:!outline-none", mode === "control" ? "cursor-default" : "pointer-events-none")}
        aria-label={mode === "control" ? "Live browser (you're in control)" : "Live browser (view only)"}
        role="img"
      />
      {state !== "connected" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/70 text-sm text-muted-foreground backdrop-blur-sm">
          {state === "unavailable" ? <MonitorOff className="size-5" /> : <LoaderCircle className="size-5 animate-spin" />}
          <span>{state === "unavailable" ? (message ?? "Live view unavailable") : state === "reconnecting" ? "Reconnecting to the browser…" : "Connecting to the browser…"}</span>
        </div>
      )}
    </div>
  );
}

"use client";

import { Globe, Hand, ImageOff, LoaderCircle, MonitorPlay, MousePointer2, Pause, Play, Square, Undo2, X } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useKeptBrowserAction, useRunControl, useSignedArtifactUrl } from "@/hooks/backend/use-chat";
import { backendUrl } from "@/lib/backend/client";
import type { ControlAction, KeptBrowser } from "@/lib/backend/types";
import { isRunActive } from "@/lib/backend/types";
import { cn } from "@/lib/utils";
import { LiveScreen } from "./live-screen";
import type { RunView } from "./run-model";

function Screenshot({ artifactId }: { artifactId: string }) {
  const { data, isPending, isError } = useSignedArtifactUrl(artifactId);
  if (isPending) return <LoaderCircle className="size-5 animate-spin text-muted-foreground" />;
  if (isError || !data) return <ImageOff className="size-5 text-muted-foreground" />;
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from the API origin
  return <img src={backendUrl(data.url)} alt="Last screenshot of the agent's browser" className="max-h-full max-w-full object-contain" />;
}

interface BrowserPanelProps {
  executionId: string | null;
  run: RunView | null;
  agentName?: string | null;
  /** Chat only: the browser kept open between messages, and its chat. */
  kept?: KeptBrowser | null;
  conversationId?: string | null;
}

/**
 * The "side screen": the agent's real browser while it works. In a chat the
 * browser stays open between messages (watch it, or take control to sign in);
 * otherwise the last screenshot is shown after the run.
 */
export function BrowserPanel({ executionId, run, agentName, kept, conversationId }: BrowserPanelProps) {
  const control = useRunControl();
  const keptAction = useKeptBrowserAction();
  const status = run?.status ?? null;
  const active = isRunActive(status);
  // Between messages: the chat's kept browser (a run, when active, takes precedence).
  const idle = !active && !!kept && !!conversationId;
  const idleControl = idle && kept.status === "takeover" && kept.controlledByMe;
  const live = !!(active && run?.browserLive && run.sessionId) || (idle && kept.liveViewAvailable);
  const waiting = status === "waiting_for_approval";
  const url = idle ? (kept.currentUrl ?? "about:blank") : (run?.url ?? "about:blank");

  // While the user drives the kept browser, keep it from closing as idle.
  const { mutate: keptMutate } = keptAction;
  useEffect(() => {
    if (!idleControl || !conversationId) return;
    const id = window.setInterval(() => keptMutate({ conversationId, action: "keep-alive" }), 120_000);
    return () => window.clearInterval(id);
  }, [idleControl, conversationId, keptMutate]);

  const keptDo = (action: "take-control" | "hand-back" | "close", done: string) => {
    if (!conversationId) return;
    keptAction.mutate({ conversationId, action }, { onSuccess: () => toast.success(done), onError: (err) => toast.error(err.message) });
  };

  const send = (action: ControlAction, done: string) => {
    if (!executionId) return;
    control.mutate(
      { executionId, action },
      {
        onSuccess: () => toast.success(done),
        onError: (err) => toast.error(err.message),
      },
    );
  };

  const statusLabel = idle
    ? idleControl
      ? "You're in control"
      : "Open"
    : !run
    ? "No task yet"
    : run.takeover
      ? "You're in control"
      : status === "queued"
        ? "Waiting for a browser"
        : status === "running"
          ? live
            ? "Live"
            : "Starting browser…"
          : status === "paused"
            ? "Paused"
            : waiting
              ? "Waiting for you"
              : status === "completed"
                ? "Finished"
                : status === "failed"
                  ? "Failed"
                  : status === "cancelled"
                    ? "Stopped"
                    : "";

  return (
    <section aria-label="Agent's browser" className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      {/* Toolbar: address + controls */}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted/60 px-2.5 text-xs">
          <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-muted-foreground" title={url}>
            {url}
          </span>
        </div>
        <span
          className={cn(
            "hidden shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] sm:inline-flex",
            live ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              run?.takeover || idleControl ? "bg-warning" : live && (status === "running" || idle) ? "animate-pulse bg-success" : waiting ? "bg-warning" : "bg-muted-foreground",
            )}
          />
          {statusLabel}
        </span>
        {idle && (
          <div className="flex items-center gap-0.5">
            {kept.liveViewAvailable && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={idleControl ? "secondary" : "ghost"}
                    size="icon-xs"
                    aria-label={idleControl ? "Stop controlling the browser" : "Take control of the browser"}
                    disabled={keptAction.isPending}
                    onClick={() =>
                      idleControl ? keptDo("hand-back", "Done: the browser stays open for your next message") : keptDo("take-control", "You're in control of the browser")
                    }
                  >
                    {idleControl ? <Undo2 /> : <Hand />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{idleControl ? "Stop controlling" : "Take control (e.g. to sign in)"}</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Close the browser"
                  className="hover:text-destructive"
                  disabled={keptAction.isPending}
                  onClick={() => keptDo("close", "Browser closed")}
                >
                  <X />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Close browser</TooltipContent>
            </Tooltip>
          </div>
        )}
        {active && executionId && (
          <div className="flex items-center gap-0.5">
            {status === "running" && !run?.takeover && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label="Pause" disabled={control.isPending} onClick={() => send("pause", "Pausing at the next safe point")}>
                    <Pause />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Pause</TooltipContent>
              </Tooltip>
            )}
            {status === "paused" && !run?.takeover && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label="Resume" disabled={control.isPending} onClick={() => send("resume", "Resuming")}>
                    <Play />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Resume</TooltipContent>
              </Tooltip>
            )}
            {live && status !== "queued" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={run?.takeover ? "secondary" : "ghost"}
                    size="icon-xs"
                    aria-label={run?.takeover ? "Hand control back to the agent" : "Take control of the browser"}
                    disabled={control.isPending}
                    onClick={() => (run?.takeover ? send("release", "Handing control back to the agent") : send("takeover", "Taking control: the agent waits until you hand it back"))}
                  >
                    {run?.takeover ? <Undo2 /> : <Hand />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{run?.takeover ? "Hand back to the agent" : "Take control"}</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Stop the task" className="hover:text-destructive" disabled={control.isPending} onClick={() => send("stop", "Stopping the task")}>
                  <Square />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Stop</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {/* Screen */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black/40">
        {idle && live ? (
          <LiveScreen key={`${kept.sessionId}:${idleControl ? "control" : "view"}`} sessionId={kept.sessionId} mode={idleControl ? "control" : "view"} />
        ) : live && run?.sessionId ? (
          <LiveScreen key={`${run.sessionId}:${run.takeover ? "control" : "view"}`} sessionId={run.sessionId} mode={run.takeover ? "control" : "view"} />
        ) : run?.lastScreenshotId && !active ? (
          <Screenshot artifactId={run.lastScreenshotId} />
        ) : (
          <div className="flex max-w-xs flex-col items-center gap-3 px-6 text-center text-sm text-muted-foreground">
            {active ? <LoaderCircle className="size-6 animate-spin" /> : <MonitorPlay className="size-6" />}
            <p>
              {active
                ? status === "queued"
                  ? "Waiting for a free browser…"
                  : "Starting the browser…"
                : idle
                  ? "The browser is open, but this agent runs it headless, so there's nothing to show."
                  : run
                    ? "The browser has closed. Your next message opens a new one."
                    : `When ${agentName ?? "the agent"} starts working, you'll watch its browser here, live.`}
            </p>
          </div>
        )}
        {/* View-only screen: offer control right where people try to click. */}
        {live && ((idle && !idleControl) || (active && !run?.takeover && status !== "queued")) && (
          <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">
            <Button
              size="sm"
              className="shadow-lg"
              disabled={idle ? keptAction.isPending : control.isPending}
              onClick={() =>
                idle
                  ? keptDo("take-control", "You're in control: click and type in the browser")
                  : send("takeover", "Taking control: the agent waits until you hand it back")
              }
            >
              <Hand /> Take control to click and type
            </Button>
          </div>
        )}
        {(run?.takeover && active) || idleControl ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
            <span className="flex items-center gap-1.5 rounded-full bg-warning/90 px-3 py-1 text-xs font-medium text-black shadow">
              <MousePointer2 className="size-3" />
              {idleControl ? "You're controlling the browser. Send your next message when you're done." : "You're controlling the browser. Hand it back when you're done."}
            </span>
          </div>
        ) : null}
      </div>
      {idle && (
        <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          Kept open for your next message. Take control to sign in yourself (no need to share passwords in chat). Closes after
          10 minutes without activity, or when you leave this page.
        </p>
      )}
    </section>
  );
}

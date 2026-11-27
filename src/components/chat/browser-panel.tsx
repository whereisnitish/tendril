"use client";

import { Globe, Hand, ImageOff, LoaderCircle, MonitorPlay, MousePointer2, Pause, Play, Square, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRunControl, useSignedArtifactUrl } from "@/hooks/backend/use-chat";
import { backendUrl } from "@/lib/backend/client";
import type { ControlAction } from "@/lib/backend/types";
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
}

/** The "side screen": the agent's real browser while it works, its last screenshot afterwards. */
export function BrowserPanel({ executionId, run, agentName }: BrowserPanelProps) {
  const control = useRunControl();
  const status = run?.status ?? null;
  const active = isRunActive(status);
  const live = !!(active && run?.browserLive && run.sessionId);
  const waiting = status === "waiting_for_approval";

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

  const statusLabel = !run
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
          <span className="truncate font-mono text-muted-foreground" title={run?.url ?? undefined}>
            {run?.url ?? "about:blank"}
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
              run?.takeover ? "bg-warning" : live && status === "running" ? "animate-pulse bg-success" : waiting ? "bg-warning" : "bg-muted-foreground",
            )}
          />
          {statusLabel}
        </span>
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
        {live && run?.sessionId ? (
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
                : run
                  ? "The browser closed when the task ended."
                  : `When ${agentName ?? "the agent"} starts working, you'll watch its browser here, live.`}
            </p>
          </div>
        )}
        {run?.takeover && (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
            <span className="flex items-center gap-1.5 rounded-full bg-warning/90 px-3 py-1 text-xs font-medium text-black shadow">
              <MousePointer2 className="size-3" /> You&apos;re controlling the browser. Hand it back when you&apos;re done.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

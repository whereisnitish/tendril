"use client";

import { Brain, ChevronRight, CircleAlert, CircleCheck, CircleX, LoaderCircle, MousePointerClick, RotateCcw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { AGENT_COLORS, AGENT_ICONS } from "@/components/shared/agent-avatar";
import { Button } from "@/components/ui/button";
import { useRunEvents } from "@/hooks/backend/use-chat";
import type { BackendAgent, Turn } from "@/lib/backend/types";
import { isRunActive } from "@/lib/backend/types";
import { formatDuration, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AwaitingCard } from "./awaiting-card";
import { buildRunView, FAILURE_TEXT, type RunView, type Step } from "./run-model";
import { RunOutputView } from "./run-output";

function AgentMark({ agent }: { agent?: BackendAgent }) {
  const Icon = AGENT_ICONS[agent?.icon ?? "bot"] ?? AGENT_ICONS.bot;
  return (
    <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg ring-1 [&_svg]:size-3.5", AGENT_COLORS[agent?.color ?? "violet"])}>
      <Icon />
    </span>
  );
}

export function StepRow({ step }: { step: Step }) {
  const icon =
    step.kind === "thought" ? (
      <Brain className="size-3.5 text-primary/80" />
    ) : step.kind === "warning" ? (
      <TriangleAlert className="size-3.5 text-warning" />
    ) : step.kind === "action" ? (
      step.state === "pending" ? (
        <LoaderCircle className="size-3.5 animate-spin text-info" />
      ) : step.state === "failed" ? (
        <CircleX className="size-3.5 text-destructive" />
      ) : (
        <MousePointerClick className="size-3.5 text-info" />
      )
    ) : (
      <span className="mx-[5px] size-1 rounded-full bg-muted-foreground/60" />
    );
  return (
    <li className="flex gap-2.5">
      <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">{icon}</span>
      <span
        className={cn(
          "min-w-0 text-[13px] leading-5",
          step.kind === "thought" ? "line-clamp-3 text-muted-foreground italic" : step.kind === "system" ? "text-muted-foreground" : "text-foreground/90",
        )}
        title={step.detail ?? (step.kind === "thought" ? step.text : undefined)}
      >
        {step.text}
      </span>
    </li>
  );
}

const LIVE_STEPS_SHOWN = 6;

function LiveSteps({ steps }: { steps: Step[] }) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(steps.length - LIVE_STEPS_SHOWN, 0);
  return (
    <div className="space-y-1.5">
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="text-xs text-muted-foreground hover:text-foreground">
          Show {hidden} earlier step{hidden === 1 ? "" : "s"}
        </button>
      )}
      <ol className="space-y-1.5" aria-live="polite" aria-label="Agent progress">
        {steps.slice(hidden).map((s) => (
          <StepRow key={s.key} step={s} />
        ))}
      </ol>
    </div>
  );
}

/** Steps of a finished run, loaded on demand. */
function PastSteps({ executionId, count }: { executionId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const { data, isPending, isError } = useRunEvents(executionId, open);
  const steps = data ? buildRunView(data, null).steps : [];
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {open ? "Hide steps" : `Show ${count} step${count === 1 ? "" : "s"}`}
      </button>
      {open && (
        <div className="mt-2 border-l pl-3">
          {isPending ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : isError ? (
            <p className="text-xs text-destructive">Couldn&apos;t load the steps.</p>
          ) : (
            <ol className="space-y-1.5">
              {steps.map((s) => (
                <StepRow key={s.key} step={s} />
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

interface ChatTurnProps {
  turn: Turn;
  agent?: BackendAgent;
  /** Live view of this turn's run (only for the turn being streamed). */
  live: RunView | null;
  onRetry?: (content: string) => void;
  retryDisabled?: boolean;
}

export function ChatTurn({ turn, agent, live, onRetry, retryDisabled }: ChatTurnProps) {
  const exec = turn.execution;
  const agentName = turn.agentName ?? agent?.name ?? "Agent";
  const status = live?.status ?? exec?.status ?? null;
  const active = isRunActive(status);
  const awaiting = live ? live.awaiting : exec?.awaiting;
  const failed = status === "failed" || status === "cancelled";
  const errorCode = live?.error?.code ?? exec?.errorCode ?? null;
  const errorMessage = live?.error?.message || exec?.errorMessage || null;

  return (
    <div className="space-y-4">
      {/* User */}
      <div className="flex justify-end">
        <div className="max-w-[85%] space-y-1">
          <div className="rounded-2xl rounded-br-md bg-primary/15 px-3.5 py-2 text-sm whitespace-pre-wrap ring-1 ring-primary/20">{turn.content}</div>
          <p className="text-right text-[11px] text-muted-foreground">{formatTime(turn.createdAt)}</p>
        </div>
      </div>

      {/* Agent */}
      <div className="flex gap-3">
        <AgentMark agent={agent} />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <span className="font-medium">{agentName}</span>
            <span className="text-xs text-muted-foreground">
              {status === "queued"
                ? "Waiting for a free browser…"
                : status === "running"
                  ? live?.takeover
                    ? "Waiting while you control the browser"
                    : "Working…"
                  : status === "paused"
                    ? "Paused"
                    : status === "waiting_for_approval"
                      ? "Waiting for you"
                      : status === "completed"
                        ? `Done${exec?.durationMs ? ` in ${formatDuration(exec.durationMs / 1000)}` : ""}`
                        : status === "cancelled"
                          ? "Stopped"
                          : status === "failed"
                            ? "Failed"
                            : ""}
            </span>
          </div>

          {active && live && (live.steps.length > 0 ? <LiveSteps steps={live.steps} /> : <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" /> Getting started…</p>)}
          {active && !live && <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" /> Working…</p>}

          {status === "waiting_for_approval" && awaiting && exec && (
            <AwaitingCard executionId={exec.id} awaiting={awaiting} agentName={agentName} canTakeOver={!!live?.browserLive} />
          )}

          {status === "completed" && exec?.output && <RunOutputView output={exec.output} />}
          {status === "completed" && !exec?.output && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleCheck className="size-4 text-success" /> {live?.summary || "Finished."}
            </p>
          )}

          {failed && (
            <div className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm", status === "failed" ? "border-destructive/30 bg-destructive/5" : "bg-muted/30")}>
              <CircleAlert className={cn("mt-0.5 size-4 shrink-0", status === "failed" ? "text-destructive" : "text-muted-foreground")} />
              <div className="min-w-0 flex-1 space-y-2">
                <p>{(errorCode && FAILURE_TEXT[errorCode]) || errorMessage || (status === "cancelled" ? "Stopped." : "The task failed.")}</p>
                {errorCode && FAILURE_TEXT[errorCode] && errorMessage && errorMessage !== FAILURE_TEXT[errorCode] && (
                  <p className="text-xs break-words text-muted-foreground">{errorMessage}</p>
                )}
                {onRetry && (
                  <Button size="xs" variant="outline" disabled={retryDisabled} onClick={() => onRetry(turn.content)}>
                    <RotateCcw /> Try again
                  </Button>
                )}
              </div>
            </div>
          )}

          {!active && exec && exec.totalSteps > 0 && <PastSteps executionId={exec.id} count={exec.totalSteps} />}
        </div>
      </div>
    </div>
  );
}

"use client";

import { Brain, CircleX, Eye, MousePointerClick, type LucideIcon } from "lucide-react";
import { ArtifactImage } from "@/components/shared/artifact-image";
import { toolLabel } from "@/lib/catalog";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ExecutionStep, Screenshot, StepKind } from "@/types";

const KIND: Record<StepKind, { icon: LucideIcon; label: string; className: string }> = {
  thought: { icon: Brain, label: "Reasoning", className: "bg-primary/12 text-primary ring-primary/25" },
  action: { icon: MousePointerClick, label: "Action", className: "bg-info/12 text-info ring-info/25" },
  observation: { icon: Eye, label: "Observation", className: "bg-muted text-muted-foreground ring-foreground/10" },
  error: { icon: CircleX, label: "Error", className: "bg-destructive/12 text-destructive ring-destructive/25" },
};

export function ExecutionTimeline({
  steps,
  screenshots,
  onOpenScreenshot,
}: {
  steps: ExecutionStep[];
  screenshots: Screenshot[];
  onOpenScreenshot: (shot: Screenshot) => void;
}) {
  if (steps.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No steps were recorded for this run.</p>;
  }
  const shotMap = new Map(screenshots.map((s) => [s.id, s]));

  return (
    <ol className="relative space-y-0">
      {steps.map((step, i) => {
        const meta = KIND[step.kind];
        const Icon = meta.icon;
        const shot = step.screenshotId ? shotMap.get(step.screenshotId) : undefined;
        const call = step.toolCall;
        return (
          <li key={step.id} className="relative flex gap-3 pb-5 last:pb-0">
            {i < steps.length - 1 && <span className="absolute top-8 bottom-0 left-[13px] w-px bg-border" aria-hidden />}
            <span className={cn("z-10 flex size-7 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset", meta.className)}>
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className={cn("text-sm font-medium", step.kind === "error" && "text-destructive")}>{step.title}</p>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  #{i + 1} · {formatTime(step.timestamp)}
                </span>
              </div>
              <span className="sr-only">{meta.label}</span>
              {step.detail && <p className="mt-0.5 text-sm text-muted-foreground">{step.detail}</p>}
              {step.url && <p className="mt-1 truncate font-mono text-xs text-muted-foreground/80">{step.url}</p>}
              {call && (
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-muted/30 px-2.5 py-1.5 font-mono text-xs">
                  <span className="text-foreground">{call.tool}</span>
                  <span className="text-muted-foreground/60">·</span>
                  <span className="text-muted-foreground">{toolLabel(call.tool)}</span>
                  <span className="text-muted-foreground/60">·</span>
                  <span className="text-muted-foreground tabular-nums">{call.durationMs}ms</span>
                  {call.result && (
                    <>
                      <span className="text-muted-foreground/60">→</span>
                      <span className={call.status === "error" ? "text-destructive" : "text-success"}>{call.result}</span>
                    </>
                  )}
                </div>
              )}
              {shot && (
                <button
                  type="button"
                  onClick={() => onOpenScreenshot(shot)}
                  className="mt-2 block w-48 overflow-hidden rounded-md ring-1 ring-foreground/10 outline-none hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Open screenshot: ${shot.title}`}
                >
                  <ArtifactImage artifactId={shot.id} alt={shot.title} className="aspect-[16/10] w-full" />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

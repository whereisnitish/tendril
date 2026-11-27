"use client";

import { ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { cn } from "@/lib/utils";
import type { Agent, WorkflowStep } from "@/types";

/** Short label: "Lead Research Agent" → "Lead Research". */
function shortName(name: string) {
  return name.replace(/\s+Agent$/i, "");
}

/** Horizontal agent → agent preview of a workflow. Scrolls on narrow screens. */
export function WorkflowPipeline({ steps, agents, running }: { steps: WorkflowStep[]; agents: Agent[]; running?: boolean }) {
  return (
    <div className="scrollbar-thin -mx-1 overflow-x-auto px-1 pb-1">
      <ol className="flex min-w-max items-center gap-1.5" aria-label="Workflow steps">
        {steps.map((step, i) => {
          const agent = agents.find((a) => a.id === step.agentId);
          return (
            <Fragment key={step.id}>
              {i > 0 && (
                <li aria-hidden className="flex items-center">
                  <span className="relative h-px w-5 overflow-hidden bg-foreground/15">
                    {running && <span className="absolute inset-y-0 -left-2 w-2 animate-[flow_1.4s_linear_infinite] bg-primary" />}
                  </span>
                  <ChevronRight className={cn("-ml-1 size-3", running ? "text-primary" : "text-foreground/25")} />
                </li>
              )}
              <li className="flex items-center gap-2 rounded-lg border bg-background/50 py-1.5 pr-2.5 pl-1.5">
                {agent ? <AgentAvatar icon={agent.icon} color={agent.color} size="sm" /> : <span className="size-7 rounded-lg bg-muted" />}
                <span className="flex flex-col">
                  <span className="text-[10px] text-muted-foreground tabular-nums">Step {i + 1}</span>
                  <span className={cn("text-xs font-medium whitespace-nowrap", !agent && "text-muted-foreground line-through")}>
                    {shortName(agent?.name ?? step.label)}
                  </span>
                </span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {/* Local keyframes for the running connector. */}
      <style>{`@keyframes flow { from { transform: translateX(0) } to { transform: translateX(36px) } }`}</style>
    </div>
  );
}

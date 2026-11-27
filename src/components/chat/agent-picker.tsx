"use client";

import { Plus } from "lucide-react";
import { AGENT_COLORS, AGENT_ICONS } from "@/components/shared/agent-avatar";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BackendAgent } from "@/lib/backend/types";
import { cn } from "@/lib/utils";

const NEW_AGENT = "__new__";

export function AgentPicker({
  agents,
  value,
  onChange,
  onCreate,
  disabled,
}: {
  agents: BackendAgent[];
  value: string | null;
  onChange: (id: string) => void;
  onCreate: () => void;
  disabled?: boolean;
}) {
  return (
    <Select value={value ?? undefined} onValueChange={(v) => (v === NEW_AGENT ? onCreate() : onChange(v))} disabled={disabled}>
      <SelectTrigger size="sm" className="h-8 max-w-64 min-w-44" aria-label="Agent">
        <SelectValue placeholder="Choose an agent" />
      </SelectTrigger>
      <SelectContent align="start" className="min-w-64">
        {agents.map((a) => {
          const Icon = AGENT_ICONS[a.icon] ?? AGENT_ICONS.bot;
          return (
            <SelectItem key={a.id} value={a.id} disabled={a.status === "paused"}>
              <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-md ring-1 [&_svg]:size-3", AGENT_COLORS[a.color] ?? AGENT_COLORS.violet)}>
                <Icon />
              </span>
              <span className="truncate">{a.name}</span>
              <span className="ml-auto truncate pl-2 font-mono text-[10px] text-muted-foreground">
                {a.status === "paused" ? "paused" : a.llm.model}
              </span>
            </SelectItem>
          );
        })}
        {agents.length > 0 && <SelectSeparator />}
        <SelectItem value={NEW_AGENT}>
          <Plus className="size-3.5" /> New agent…
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

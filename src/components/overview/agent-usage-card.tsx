"use client";

import Link from "next/link";
import { SERIES } from "@/components/charts/chart-kit";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatNumber, formatPercent } from "@/lib/format";
import type { Agent, AgentPerformance } from "@/types";

/** Horizontal bar list: share of executions per agent (single series). */
export function AgentUsageCard({ data, agents, loading }: { data: AgentPerformance[]; agents: Agent[]; loading?: boolean }) {
  const top = [...data].sort((a, b) => b.executions - a.executions).slice(0, 6);
  const max = Math.max(1, ...top.map((d) => d.executions));
  const total = data.reduce((s, d) => s + d.executions, 0) || 1;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent usage</CardTitle>
        <CardDescription>Executions per agent, last 14 days</CardDescription>
        <CardAction>
          <Link href="/dashboard/analytics" className="text-xs text-muted-foreground hover:text-foreground">
            Analytics →
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full" />
            ))}
          </div>
        ) : (
          <ul className="space-y-3.5">
            {top.map((d) => {
              const agent = agents.find((a) => a.id === d.agentId);
              return (
                <li key={d.agentId}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link href={`/dashboard/agents/${d.agentId}`} className="group block space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />}
                            <span className="truncate group-hover:underline">{d.name}</span>
                          </span>
                          <span className="shrink-0 text-muted-foreground tabular-nums">{formatNumber(d.executions)}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted">
                          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(d.executions / max) * 100}%`, background: SERIES[0] }} />
                        </div>
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      {formatNumber(d.executions)} runs · {formatPercent(d.executions / total)} of total · {formatPercent(d.successRate)} success
                    </TooltipContent>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCompact, formatDuration, formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Agent, AgentPerformance } from "@/types";

type SortKey = "name" | "executions" | "successRate" | "avgDurationSeconds" | "tokens";

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: "name", label: "Agent" },
  { key: "executions", label: "Executions", className: "text-right" },
  { key: "successRate", label: "Success rate" },
  { key: "avgDurationSeconds", label: "Avg duration", className: "text-right hidden sm:table-cell" },
  { key: "tokens", label: "Tokens", className: "text-right hidden md:table-cell" },
];

export function AgentPerformanceTable({ rows, agents }: { rows: AgentPerformance[]; agents: Agent[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "executions", dir: "desc" });
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const sorted = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sort.key === "name") return a.name.localeCompare(b.name) * dir;
      return (a[sort.key] - b[sort.key]) * dir;
    });
  }, [rows, sort]);

  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No agents to compare yet.</p>;

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {COLUMNS.map((c) => {
            const active = sort.key === c.key;
            const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
            return (
              <TableHead key={c.key} className={c.className} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                <button
                  type="button"
                  onClick={() => toggle(c.key)}
                  className={cn("inline-flex items-center gap-1 rounded hover:text-foreground", active && "text-foreground")}
                >
                  {c.label}
                  <Icon className={cn("size-3", !active && "opacity-40")} />
                </button>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((r) => {
          const agent = agentMap.get(r.agentId);
          const rate = r.successRate;
          return (
            <TableRow key={r.agentId}>
              <TableCell className="max-w-[16rem]">
                <Link href={`/dashboard/agents/${r.agentId}`} className="flex items-center gap-2 hover:underline">
                  {agent && <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />}
                  <span className="truncate font-medium">{r.name}</span>
                </Link>
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatNumber(r.executions)}</TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-16 rounded-full bg-foreground/[0.08] sm:w-24" aria-hidden>
                    <div
                      className={cn("h-1.5 rounded-full", rate >= 0.93 ? "bg-success" : rate >= 0.85 ? "bg-warning" : "bg-destructive")}
                      style={{ width: `${rate * 100}%` }}
                    />
                  </div>
                  <span className="text-sm tabular-nums">{formatPercent(rate)}</span>
                </div>
              </TableCell>
              <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{formatDuration(r.avgDurationSeconds)}</TableCell>
              <TableCell className="hidden text-right text-muted-foreground tabular-nums md:table-cell">{formatCompact(r.tokens)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

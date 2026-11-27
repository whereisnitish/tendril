"use client";

import { ArrowRight, RotateCcwClock, SearchX } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { ErrorState, EmptyState } from "@/components/shared/states";
import { ExecutionStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAgents } from "@/hooks/api/use-agents";
import { useExecutions } from "@/hooks/api/use-sessions";
import { EXECUTION_STATUS } from "@/lib/status";
import {
  formatCompact,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPercent,
  formatUsd,
  timeAgo,
} from "@/lib/format";
import type { Agent, Execution, ExecutionStatus } from "@/types";

const PAGE_SIZE = 15;
const STATUSES = Object.keys(EXECUTION_STATUS) as ExecutionStatus[];

export function HistoryView() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ExecutionStatus | "all">("all");
  const [agentId, setAgentId] = useState<string>("all");
  const [page, setPage] = useState(1);

  const { data: executions, isPending, isError, refetch } = useExecutions();
  const { data: agents = [] } = useAgents();
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (executions ?? []).filter((e) => {
      if (status !== "all" && e.status !== status) return false;
      if (agentId !== "all" && e.agentId !== agentId) return false;
      if (q) {
        const hay = `${e.taskName} ${agentMap.get(e.agentId)?.name ?? ""} ${e.error ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [executions, search, status, agentId, agentMap]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const summary = useMemo(() => {
    const finished = filtered.filter((e) => e.status === "succeeded" || e.status === "failed");
    const ok = finished.filter((e) => e.status === "succeeded").length;
    return {
      runs: filtered.length,
      successRate: finished.length ? ok / finished.length : 0,
      tokens: filtered.reduce((s, e) => s + (e.tokens ? e.tokens.input + e.tokens.output : 0), 0),
      cost: filtered.reduce((s, e) => s + (e.costUsd ?? 0), 0),
    };
  }, [filtered]);

  const filtersActive = search !== "" || status !== "all" || agentId !== "all";
  const resetFilters = () => {
    setSearch("");
    setStatus("all");
    setAgentId("all");
    setPage(1);
  };

  if (isError) return <ErrorState onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryTile label="Runs shown" value={isPending ? null : formatNumber(summary.runs)} />
        <SummaryTile label="Success rate" value={isPending ? null : formatPercent(summary.successRate)} />
        <SummaryTile label="Tokens used" value={isPending ? null : formatCompact(summary.tokens)} />
        <SummaryTile label="Estimated cost" value={isPending ? null : formatUsd(summary.cost)} />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search runs, agents, errors…"
          className="sm:w-72"
        />
        <div className="flex gap-2">
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as ExecutionStatus | "all");
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {EXECUTION_STATUS[s].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={agentId}
            onValueChange={(v) => {
              setAgentId(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by agent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All agents</SelectItem>
              {agents.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={resetFilters} className="sm:ml-auto">
            Clear filters
          </Button>
        )}
      </div>

      {isPending ? (
        <Card className="gap-0 py-0">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b px-4 py-3 last:border-0">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </Card>
      ) : (executions ?? []).length === 0 ? (
        <EmptyState
          icon={RotateCcwClock}
          title="No executions yet"
          description="When agents finish running tasks, every run appears here with its timeline, logs and output."
          action={
            <Button asChild>
              <Link href="/dashboard/tasks/new">Create a task</Link>
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No runs match your filters"
          description="Try a different search term or clear the filters."
          action={
            <Button variant="outline" onClick={resetFilters}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <>
          <Card className="gap-0 py-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Task</TableHead>
                  <TableHead className="hidden md:table-cell">Agent</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden lg:table-cell">Started</TableHead>
                  <TableHead className="hidden sm:table-cell">Duration</TableHead>
                  <TableHead className="hidden lg:table-cell">Tokens</TableHead>
                  <TableHead className="hidden xl:table-cell">Cost</TableHead>
                  <TableHead className="hidden xl:table-cell">Error</TableHead>
                  <TableHead className="w-12 pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((e) => (
                  <HistoryRow key={e.id} execution={e} agent={agentMap.get(e.agentId)} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <Pagination page={currentPage} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}

function SummaryTile({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10">
      <div className="text-xs text-muted-foreground">{label}</div>
      {value === null ? <Skeleton className="mt-1.5 h-5 w-16" /> : <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>}
    </div>
  );
}

function HistoryRow({ execution: e, agent }: { execution: Execution; agent?: Agent }) {
  const href = `/dashboard/history/${e.id}`;
  const total = e.tokens ? e.tokens.input + e.tokens.output : null;
  return (
    <TableRow className="group">
      <TableCell className="max-w-[18rem] pl-4">
        <Link href={href} className="block truncate font-medium hover:underline">
          {e.taskName}
        </Link>
        <span className="text-xs text-muted-foreground md:hidden">{agent?.name ?? "Deleted agent"}</span>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        {agent ? (
          <Link href={`/dashboard/agents/${agent.id}`} className="flex items-center gap-2 hover:underline">
            <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />
            <span className="max-w-[11rem] truncate text-sm">{agent.name}</span>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">Deleted agent</span>
        )}
      </TableCell>
      <TableCell>
        <ExecutionStatusBadge status={e.status} />
      </TableCell>
      <TableCell className="hidden text-muted-foreground lg:table-cell">
        <Tooltip>
          <TooltipTrigger className="tabular-nums">{formatDateTime(e.startedAt)}</TooltipTrigger>
          <TooltipContent>{timeAgo(e.startedAt)}</TooltipContent>
        </Tooltip>
      </TableCell>
      <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">{formatDuration(e.durationSeconds)}</TableCell>
      <TableCell className="hidden lg:table-cell">
        {e.tokens && total !== null ? (
          <Tooltip>
            <TooltipTrigger className="text-muted-foreground tabular-nums">{formatCompact(total)}</TooltipTrigger>
            <TooltipContent>
              <div className="tabular-nums">Input {formatNumber(e.tokens.input)}</div>
              <div className="tabular-nums">Output {formatNumber(e.tokens.output)}</div>
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="hidden text-muted-foreground tabular-nums xl:table-cell">{e.costUsd != null ? formatUsd(e.costUsd) : "—"}</TableCell>
      <TableCell className="hidden max-w-[16rem] xl:table-cell">
        {e.error ? (
          <Tooltip>
            <TooltipTrigger className={`block max-w-full truncate text-left text-xs ${e.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
              {e.error}
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">{e.error}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-xs text-muted-foreground/60">—</span>
        )}
      </TableCell>
      <TableCell className="pr-4 text-right">
        <Button variant="ghost" size="icon-sm" asChild>
          <Link href={href} aria-label={`View execution details for ${e.taskName}`}>
            <ArrowRight />
          </Link>
        </Button>
      </TableCell>
    </TableRow>
  );
}

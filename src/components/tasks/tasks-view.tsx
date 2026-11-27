"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, ListChecks, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { PriorityIndicator, TaskStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgents } from "@/hooks/api/use-agents";
import { useTasks } from "@/hooks/api/use-tasks";
import { formatDateTime, formatDuration, hostname, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Agent, Task, TaskQuery, TaskStatus } from "@/types";
import { isActive, TaskActionsMenu, useTaskActions } from "./task-actions";
import { TaskDetailsSheet } from "./task-details-sheet";

type SortBy = NonNullable<TaskQuery["sortBy"]>;
type DateRange = NonNullable<TaskQuery["dateRange"]>;

const STATUS_TABS: { value: TaskStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "queued", label: "Queued" },
  { value: "waiting_approval", label: "Approval" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
];

const DATE_OPTIONS: { value: DateRange; label: string }[] = [
  { value: "all", label: "Any time" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: "createdAt", label: "Created" },
  { value: "name", label: "Name" },
  { value: "priority", label: "Priority" },
  { value: "status", label: "Status" },
];

const PAGE_SIZE = 10;

function useDebounced<T>(value: T, ms = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function SortHeader({
  label,
  column,
  sortBy,
  sortDir,
  onSort,
  className,
}: {
  label: string;
  column: SortBy;
  sortBy: SortBy;
  sortDir: "asc" | "desc";
  onSort: (c: SortBy) => void;
  className?: string;
}) {
  const active = sortBy === column;
  const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className} aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn("-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground", active && "text-foreground")}
      >
        {label}
        <Icon className={cn("size-3", !active && "opacity-40")} />
      </button>
    </TableHead>
  );
}

function StatusCell({ task }: { task: Task }) {
  return (
    <div className="flex min-w-32 flex-col gap-1.5">
      <TaskStatusBadge status={task.status} />
      {isActive(task) && (
        <div className="flex items-center gap-2">
          <Progress value={task.progress} className="h-0.5 w-20" />
          <span className="text-[11px] text-muted-foreground tabular-nums">{task.progress}%</span>
        </div>
      )}
    </div>
  );
}

function AgentCell({ agent }: { agent?: Agent }) {
  if (!agent) return <span className="text-muted-foreground">Deleted agent</span>;
  return (
    <Link href={`/dashboard/agents/${agent.id}`} className="inline-flex max-w-48 items-center gap-2 hover:underline">
      <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />
      <span className="truncate">{agent.name}</span>
    </Link>
  );
}

export function TasksView() {
  const [search, setSearchRaw] = useState("");
  const [status, setStatusRaw] = useState<TaskStatus | "all">("all");
  const [agentId, setAgentIdRaw] = useState<string>("all");
  const [dateRange, setDateRangeRaw] = useState<DateRange>("all");
  const [sortBy, setSortByRaw] = useState<SortBy>("createdAt");
  const [sortDir, setSortDirRaw] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [details, setDetails] = useState<Task | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Any filter or sort change returns to the first page.
  const withReset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
    };
  const setSearch = withReset(setSearchRaw);
  const setStatus = withReset(setStatusRaw);
  const setAgentId = withReset(setAgentIdRaw);
  const setDateRange = withReset(setDateRangeRaw);
  const setSortBy = withReset(setSortByRaw);
  const setSortDir = withReset(setSortDirRaw);
  const openDetails = (task: Task) => {
    setDetails(task);
    setDetailsOpen(true);
  };

  const debouncedSearch = useDebounced(search);
  const query: TaskQuery = { search: debouncedSearch, status, agentId, dateRange, sortBy, sortDir, page, pageSize: PAGE_SIZE };
  const { data, isPending, isError, refetch } = useTasks(query);
  const { data: agents = [] } = useAgents();
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const { actions, dialog } = useTaskActions();

  // If the current page empties (e.g. after a delete), show the last page instead.
  const lastPage = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  if (data && page > lastPage && data.total > 0) setPage(lastPage);

  const filtersActive = debouncedSearch !== "" || status !== "all" || agentId !== "all" || dateRange !== "all";
  const clearFilters = () => {
    setSearch("");
    setStatus("all");
    setAgentId("all");
    setDateRange("all");
  };

  const onSort = (column: SortBy) => {
    if (column === sortBy) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortBy(column);
      setSortDir(column === "name" ? "asc" : "desc");
    }
  };

  const items = data?.items ?? [];
  // Prefer the freshest copy from the live-updating list.
  const sheetTask = details ? (items.find((t) => t.id === details.id) ?? details) : null;

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Browser automation jobs assigned to your agents. Each task runs independently in its own browser session."
        actions={
          <Button asChild>
            <Link href="/dashboard/tasks/new">
              <Plus /> Create task
            </Link>
          </Button>
        }
      />

      <div className="space-y-4">
        <Tabs value={status} onValueChange={(v) => setStatus(v as TaskStatus | "all")}>
          <div className="scrollbar-thin -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <TabsList>
              {STATUS_TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="px-2.5">
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search tasks, URLs or agents…" className="lg:w-80" />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by agent">
                <SelectValue placeholder="All agents" />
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
            <Select value={dateRange} onValueChange={(v) => setDateRange(v as DateRange)}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Filter by date">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortBy)}>
              <SelectTrigger className="w-full sm:w-36" aria-label="Sort by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    Sort: {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              onClick={() => setSortDir(sortDir === "asc" ? "desc" : "asc")}
              aria-label={`Sort ${sortDir === "asc" ? "descending" : "ascending"}`}
            >
              {sortDir === "asc" ? <ArrowUp /> : <ArrowDown />}
              {sortDir === "asc" ? "Ascending" : "Descending"}
            </Button>
          </div>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="lg:ml-auto">
              Clear filters
            </Button>
          )}
        </div>

        {isError ? (
          <ErrorState onRetry={() => void refetch()} />
        ) : !isPending && items.length === 0 ? (
          filtersActive ? (
            <EmptyState
              icon={ListChecks}
              title="No tasks match your filters"
              description="Try a different search term or widen the date range."
              action={
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={ListChecks}
              title="No tasks yet"
              description="Create a task, pick an agent, and it will open a browser and get to work."
              action={
                <Button asChild>
                  <Link href="/dashboard/tasks/new">
                    <Plus /> Create task
                  </Link>
                </Button>
              }
            />
          )
        ) : (
          <>
            {/* Desktop / tablet table */}
            <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <SortHeader label="Task" column="name" sortBy={sortBy} sortDir={sortDir} onSort={onSort} className="pl-4" />
                    <TableHead>Agent</TableHead>
                    <TableHead className="hidden xl:table-cell">Target website</TableHead>
                    <TableHead>Status</TableHead>
                    <SortHeader label="Priority" column="priority" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                    <SortHeader label="Created" column="createdAt" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                    <TableHead>Duration</TableHead>
                    <TableHead className="w-12 pr-4">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isPending
                    ? Array.from({ length: 8 }).map((_, i) => (
                        <TableRow key={i}>
                          {Array.from({ length: 8 }).map((__, j) => (
                            <TableCell key={j} className={cn(j === 0 && "pl-4", j === 2 && "hidden xl:table-cell")}>
                              <Skeleton className={cn("h-4", j === 0 ? "w-56" : "w-20")} />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    : items.map((task) => (
                        <TableRow key={task.id} className="cursor-pointer" onClick={() => openDetails(task)}>
                          <TableCell className="max-w-80 pl-4">
                            <div className="truncate font-medium">{task.name}</div>
                            <div className="truncate text-xs text-muted-foreground xl:hidden">{hostname(task.targetUrl)}</div>
                          </TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <AgentCell agent={agentMap.get(task.agentId)} />
                          </TableCell>
                          <TableCell className="hidden max-w-48 xl:table-cell">
                            <span className="block truncate font-mono text-xs text-muted-foreground">{hostname(task.targetUrl)}</span>
                          </TableCell>
                          <TableCell>
                            <StatusCell task={task} />
                          </TableCell>
                          <TableCell>
                            <PriorityIndicator priority={task.priority} />
                          </TableCell>
                          <TableCell className="text-muted-foreground" title={formatDateTime(task.createdAt)}>
                            {timeAgo(task.createdAt)}
                          </TableCell>
                          <TableCell className="text-muted-foreground tabular-nums">
                            {isActive(task) ? <span className="text-info">In progress</span> : formatDuration(task.durationSeconds)}
                          </TableCell>
                          <TableCell className="pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                            <TaskActionsMenu task={task} actions={actions} onViewDetails={() => openDetails(task)} />
                          </TableCell>
                        </TableRow>
                      ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile stacked cards */}
            <div className="space-y-2 md:hidden">
              {isPending
                ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)
                : items.map((task) => {
                    const agent = agentMap.get(task.agentId);
                    return (
                      <div key={task.id} className="rounded-xl border bg-card p-3">
                        <div className="flex items-start gap-2">
                          <button type="button" onClick={() => openDetails(task)} className="min-w-0 flex-1 text-left">
                            <div className="truncate text-sm font-medium">{task.name}</div>
                            <div className="truncate text-xs text-muted-foreground">{hostname(task.targetUrl)}</div>
                          </button>
                          <TaskActionsMenu task={task} actions={actions} onViewDetails={() => openDetails(task)} />
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                          <StatusCell task={task} />
                          <PriorityIndicator priority={task.priority} />
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          {agent ? (
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <AgentAvatar icon={agent.icon} color={agent.color} size="xs" />
                              <span className="truncate">{agent.name}</span>
                            </span>
                          ) : (
                            <span>Deleted agent</span>
                          )}
                          <span className="shrink-0">
                            {timeAgo(task.createdAt)}
                            {task.durationSeconds !== undefined && ` · ${formatDuration(task.durationSeconds)}`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
            </div>

            {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} />}
          </>
        )}
      </div>

      <TaskDetailsSheet
        task={sheetTask}
        agent={sheetTask ? agentMap.get(sheetTask.agentId) : undefined}
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        actions={actions}
      />
      {dialog}
    </>
  );
}

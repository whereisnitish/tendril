"use client";

import { Bot, LayoutGrid, List, Plus, SearchX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PageContainer } from "@/components/layout/page-container";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { AgentStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAgents } from "@/hooks/api/use-agents";
import { modelName, providerList, providerInfo } from "@/lib/catalog";
import { formatDate, formatNumber, timeAgo } from "@/lib/format";
import type { Agent, AgentStatus, LLMProviderId } from "@/types";
import { useUiStore } from "@/stores/ui-store";
import { AgentActionsMenu } from "./agent-actions";

type SortKey = "name" | "lastRun" | "completed" | "created";

const SORTS: Record<SortKey, { label: string; compare: (a: Agent, b: Agent) => number }> = {
  lastRun: { label: "Last run", compare: (a, b) => (b.lastExecutionAt ?? "").localeCompare(a.lastExecutionAt ?? "") },
  name: { label: "Name", compare: (a, b) => a.name.localeCompare(b.name) },
  completed: { label: "Tasks completed", compare: (a, b) => b.tasksCompleted - a.tasksCompleted },
  created: { label: "Newest", compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
};

function ModelLabel({ agent }: { agent: Agent }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <ProviderLogo provider={agent.llm.provider} size="xs" />
      <span className="truncate">
        {providerInfo(agent.llm.provider).name} · {modelName(agent.llm.provider, agent.llm.model)}
      </span>
    </span>
  );
}

function AgentCard({ agent }: { agent: Agent }) {
  const router = useRouter();
  const href = `/dashboard/agents/${agent.id}`;
  return (
    <Card
      className="group cursor-pointer gap-4 p-4 transition-colors hover:bg-accent/40 hover:ring-foreground/15"
      onClick={() => router.push(href)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentAvatar icon={agent.icon} color={agent.color} />
          <div className="min-w-0">
            <Link href={href} className="block truncate font-medium outline-none hover:underline focus-visible:underline" onClick={(e) => e.stopPropagation()}>
              {agent.name}
            </Link>
            <ModelLabel agent={agent} />
          </div>
        </div>
        <AgentActionsMenu agent={agent} />
      </div>
      <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">{agent.description}</p>
      <div className="flex items-center justify-between gap-2">
        <AgentStatusBadge status={agent.status} />
        <span className="text-xs text-muted-foreground">Created {formatDate(agent.createdAt)}</span>
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border text-xs">
        <div className="bg-card px-3 py-2">
          <div className="text-muted-foreground">Tasks completed</div>
          <div className="mt-0.5 text-sm font-medium tabular-nums">{formatNumber(agent.tasksCompleted)}</div>
        </div>
        <div className="bg-card px-3 py-2">
          <div className="text-muted-foreground">Last execution</div>
          <div className="mt-0.5 truncate text-sm font-medium">{timeAgo(agent.lastExecutionAt)}</div>
        </div>
      </div>
    </Card>
  );
}

function AgentsTable({ agents }: { agents: Agent[] }) {
  const router = useRouter();
  return (
    <Card className="p-0">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Agent</TableHead>
            <TableHead className="hidden md:table-cell">Model</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Completed</TableHead>
            <TableHead className="hidden lg:table-cell">Last execution</TableHead>
            <TableHead className="hidden xl:table-cell">Created</TableHead>
            <TableHead className="w-12 pr-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {agents.map((agent) => (
            <TableRow key={agent.id} className="cursor-pointer" onClick={() => router.push(`/dashboard/agents/${agent.id}`)}>
              <TableCell className="max-w-sm pl-4">
                <div className="flex items-center gap-3">
                  <AgentAvatar icon={agent.icon} color={agent.color} size="sm" />
                  <div className="min-w-0">
                    <Link href={`/dashboard/agents/${agent.id}`} className="block truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                      {agent.name}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">{agent.description}</p>
                  </div>
                </div>
              </TableCell>
              <TableCell className="hidden md:table-cell">
                <ModelLabel agent={agent} />
              </TableCell>
              <TableCell>
                <AgentStatusBadge status={agent.status} />
              </TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(agent.tasksCompleted)}</TableCell>
              <TableCell className="hidden text-muted-foreground lg:table-cell">{timeAgo(agent.lastExecutionAt)}</TableCell>
              <TableCell className="hidden text-muted-foreground xl:table-cell">{formatDate(agent.createdAt)}</TableCell>
              <TableCell className="pr-4 text-right">
                <AgentActionsMenu agent={agent} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function AgentsSkeleton({ view }: { view: "grid" | "list" }) {
  if (view === "list") {
    return (
      <Card className="gap-0 p-0">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 border-b px-4 py-3 last:border-0">
            <Skeleton className="size-7 rounded-lg" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-3 w-80 max-w-full" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
        ))}
      </Card>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <Card key={i} className="gap-4 p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-lg" />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ))}
    </div>
  );
}

export function AgentsView() {
  const { data: agents, isPending, isError, refetch } = useAgents();
  const view = useUiStore((s) => s.agentsView);
  const setView = useUiStore((s) => s.setAgentsView);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<AgentStatus | "all">("all");
  const [provider, setProvider] = useState<LLMProviderId | "all">("all");
  const [sort, setSort] = useState<SortKey>("lastRun");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (agents ?? [])
      .filter((a) => status === "all" || a.status === status)
      .filter((a) => provider === "all" || a.llm.provider === provider)
      .filter((a) => !q || `${a.name} ${a.description} ${a.llm.model}`.toLowerCase().includes(q))
      .sort(SORTS[sort].compare);
  }, [agents, search, status, provider, sort]);

  const counts = useMemo(() => {
    const list = agents ?? [];
    return { active: list.filter((a) => a.status === "active").length, total: list.length };
  }, [agents]);

  const filtersActive = search !== "" || status !== "all" || provider !== "all";
  const clearFilters = () => {
    setSearch("");
    setStatus("all");
    setProvider("all");
  };

  return (
    <PageContainer>
      <PageHeader
        title="Agents"
        description={
          agents
            ? `${counts.total} ${counts.total === 1 ? "agent" : "agents"} · ${counts.active} working now. Each agent drives its own browser with your LLM keys.`
            : "AI agents that operate websites with their own browser, model and permissions."
        }
        actions={
          <Button asChild>
            <Link href="/dashboard/agents/new">
              <Plus /> Create agent
            </Link>
          </Button>
        }
      />

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput value={search} onChange={setSearch} placeholder="Search agents…" className="sm:w-64" />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={status} onValueChange={(v) => setStatus(v as AgentStatus | "all")}>
            <SelectTrigger className="w-[130px]" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="idle">Idle</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
            </SelectContent>
          </Select>
          <Select value={provider} onValueChange={(v) => setProvider(v as LLMProviderId | "all")}>
            <SelectTrigger className="w-[150px]" aria-label="Filter by provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All providers</SelectItem>
              {providerList().map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
            <SelectTrigger className="w-[160px]" aria-label="Sort agents">
              <span className="text-muted-foreground">Sort:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORTS) as SortKey[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {SORTS[k].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={view}
          onValueChange={(v) => v && setView(v as "grid" | "list")}
          className="sm:ml-auto"
          aria-label="Layout"
        >
          <ToggleGroupItem value="grid" aria-label="Grid view">
            <LayoutGrid />
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label="List view">
            <List />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {isPending ? (
        <AgentsSkeleton view={view} />
      ) : isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : agents && agents.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No agents yet"
          description="Create your first agent: pick a model, configure its browser and choose which tools it may use."
          action={
            <Button asChild>
              <Link href="/dashboard/agents/new">
                <Plus /> Create agent
              </Link>
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No agents match your filters"
          description="Try a different search term or clear the filters."
          action={
            <Button variant="outline" onClick={clearFilters}>
              Clear filters
            </Button>
          }
        />
      ) : view === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </div>
      ) : (
        <AgentsTable agents={filtered} />
      )}
    </PageContainer>
  );
}

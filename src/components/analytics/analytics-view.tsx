"use client";

import { Activity, CircleCheck, CircleX, Coins, Cpu, Download, Gauge, Timer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { downloadText } from "@/components/history/download";
import { StatCard } from "@/components/shared/stat-card";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAgents } from "@/hooks/api/use-agents";
import { useAnalytics } from "@/hooks/api/use-analytics";
import { formatCompact, formatDate, formatDuration, formatNumber, formatPercent, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AnalyticsRange } from "@/types";
import { AgentPerformanceTable } from "./agent-performance-table";
import { DailyExecutionsChart, DurationTrendChart, TokenUsageChart } from "./analytics-charts";
import { ProviderUsageList } from "./provider-usage";

const RANGES: { value: AnalyticsRange; label: string }[] = [
  { value: "7d", label: "7 days" },
  { value: "14d", label: "14 days" },
  { value: "30d", label: "30 days" },
];

export function AnalyticsView() {
  const [range, setRange] = useState<AnalyticsRange>("30d");
  const { data, isPending, isError, isFetching, refetch } = useAnalytics(range);
  const { data: agents = [] } = useAgents();

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      "date,succeeded,failed,total,tokens,avg_duration_seconds",
      ...data.daily.map((d) =>
        [formatDate(d.date, "yyyy-MM-dd"), d.succeeded, d.failed, d.succeeded + d.failed, d.tokens, d.avgDurationSeconds].join(","),
      ),
    ];
    downloadText(rows.join("\n"), `daily-executions-${range}.csv`, "text/csv");
    toast.success("CSV exported", { description: `${data.daily.length} days of execution data.` });
  };

  if (isError) return <ErrorState onRetry={() => void refetch()} />;

  const successRate = data ? data.succeeded / Math.max(1, data.totalExecutions) : 0;

  return (
    <div className={cn("space-y-6 transition-opacity", isFetching && !isPending && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={range}
          onValueChange={(v) => v && setRange(v as AnalyticsRange)}
          aria-label="Date range"
        >
          {RANGES.map((r) => (
            <ToggleGroupItem key={r.value} value={r.value} className="px-3">
              Last {r.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={!data}>
          <Download /> Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <StatCard label="Total executions" icon={Activity} loading={isPending} value={data && formatNumber(data.totalExecutions)} />
        <StatCard label="Successful" icon={CircleCheck} loading={isPending} value={data && formatNumber(data.succeeded)} />
        <StatCard label="Failed" icon={CircleX} loading={isPending} value={data && formatNumber(data.failed)} />
        <StatCard label="Success rate" icon={Gauge} loading={isPending} value={data && formatPercent(successRate)} />
        <StatCard label="Avg duration" icon={Timer} loading={isPending} value={data && formatDuration(data.avgDurationSeconds)} />
        <StatCard label="LLM tokens" icon={Cpu} loading={isPending} value={data && formatCompact(data.totalTokens)} />
        <StatCard label="Estimated cost" icon={Coins} loading={isPending} value={data && formatUsd(data.totalCostUsd)} className="col-span-2 md:col-span-1" />
      </div>

      <ChartCard title="Daily executions" description="Succeeded and failed runs per day.">
        {data ? <DailyExecutionsChart data={data.daily} /> : <ChartSkeleton />}
      </ChartCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard title="LLM token usage" description="Input and output tokens consumed per day.">
          {data ? <TokenUsageChart data={data.daily} /> : <ChartSkeleton />}
        </ChartCard>
        <ChartCard title="Average execution duration" description="Mean wall-clock time per run, per day.">
          {data ? <DurationTrendChart data={data.daily} /> : <ChartSkeleton />}
        </ChartCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <ChartCard title="Provider & model usage" description="Executions by model in this range." className="lg:col-span-2">
          {data ? <ProviderUsageList providers={data.providers} /> : <ChartSkeleton />}
        </ChartCard>
        <ChartCard title="Agent performance" description="Compare throughput, reliability and cost per agent." className="lg:col-span-3" flush>
          {data ? <AgentPerformanceTable rows={data.agents} agents={agents} /> : <div className="px-4"><ChartSkeleton /></div>}
        </ChartCard>
      </div>
    </div>
  );
}

function ChartCard({
  title,
  description,
  children,
  className,
  flush,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className={cn(flush && "px-0 [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4")}>
        {children}
      </CardContent>
    </Card>
  );
}

function ChartSkeleton() {
  return <Skeleton className="h-60 w-full" />;
}

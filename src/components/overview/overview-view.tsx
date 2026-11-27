"use client";

import { motion } from "framer-motion";
import { Bot, CircleCheck, CircleX, KeyRound, ListChecks, MonitorPlay, Plus, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgents } from "@/hooks/api/use-agents";
import { useAnalytics, useOverviewStats } from "@/hooks/api/use-analytics";
import { useCredentials } from "@/hooks/api/use-credentials";
import { formatNumber, formatPercent } from "@/lib/format";
import { ActivityFeedCard, RecentSessionsCard, RecentTasksCard } from "./activity-cards";
import { AgentUsageCard } from "./agent-usage-card";
import { ExecutionsChart } from "./executions-chart";
import { SuccessRateCard } from "./success-rate-card";

const fadeUp = {
  hidden: { opacity: 0, y: 6 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { delay: i * 0.04, duration: 0.25 } }),
};

function QuickAction({ href, icon: Icon, title, description }: { href: string; icon: LucideIcon; title: string; description: string }) {
  return (
    <Link
      href={href}
      className="group flex items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-primary/[0.03]"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-primary/20">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium group-hover:text-foreground">{title}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </span>
    </Link>
  );
}

export function OverviewView() {
  const stats = useOverviewStats();
  const analytics = useAnalytics("14d");
  const { data: agents = [] } = useAgents();
  const { data: credentials = [] } = useCredentials();
  const s = stats.data;
  const a = analytics.data;
  const hasInvalidKey = credentials.some((c) => c.status === "invalid");

  const cards = [
    { label: "Total agents", value: s && formatNumber(s.totalAgents), icon: Bot, hint: s && `${s.totalAgents - s.activeAgents} idle or paused` },
    { label: "Active agents", value: s && formatNumber(s.activeAgents), icon: Zap, hint: s && `${formatPercent(s.activeAgents / Math.max(1, s.totalAgents), 0)} of fleet working` },
    { label: "Tasks completed", value: s && formatNumber(s.tasksCompleted), icon: CircleCheck, hint: "All time" },
    { label: "Tasks failed", value: s && formatNumber(s.tasksFailed), icon: CircleX, hint: s && `${formatPercent(s.tasksFailed / Math.max(1, s.tasksCompleted + s.tasksFailed))} failure rate` },
    { label: "Browser sessions", value: s && formatNumber(s.totalSessions), icon: MonitorPlay, hint: s && `${s.liveSessions} live right now` },
  ];

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your agents, their browser sessions and how every run is going."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/dashboard/tasks/new">
                <ListChecks /> New task
              </Link>
            </Button>
            <Button asChild>
              <Link href="/dashboard/agents/new">
                <Plus /> Create agent
              </Link>
            </Button>
          </>
        }
      />

      {stats.isError ? (
        <ErrorState onRetry={() => void stats.refetch()} className="mb-6" />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {cards.map((c, i) => (
            <motion.div key={c.label} custom={i} variants={fadeUp} initial="hidden" animate="show" className={i === 4 ? "col-span-2 md:col-span-1" : undefined}>
              <StatCard label={c.label} value={c.value} icon={c.icon} hint={c.hint} loading={stats.isPending} className="h-full" />
            </motion.div>
          ))}
        </div>
      )}

      {hasInvalidKey && (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span>
            <span className="font-medium text-destructive">An API key was rejected by its provider.</span>{" "}
            <span className="text-muted-foreground">Agents using it can&apos;t start new runs.</span>
          </span>
          <Button size="sm" variant="outline" asChild>
            <Link href="/dashboard/api-keys">Review API keys</Link>
          </Button>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3 [&>*]:min-w-0">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Task executions</CardTitle>
            <CardDescription>Runs per day across all agents, last 14 days</CardDescription>
          </CardHeader>
          <CardContent>{analytics.isPending || !a ? <Skeleton className="h-[240px] w-full" /> : <ExecutionsChart data={a.daily} />}</CardContent>
        </Card>
        <SuccessRateCard succeeded={a?.succeeded ?? 0} failed={a?.failed ?? 0} loading={analytics.isPending} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3 [&>*]:min-w-0">
        <div className="xl:col-span-2 [&>*]:h-full">
          <RecentTasksCard />
        </div>
        <div className="flex flex-col gap-6">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Quick actions</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <QuickAction href="/dashboard/agents/new" icon={Bot} title="Create agent" description="Configure a model, browser and tool permissions." />
              <QuickAction href="/dashboard/tasks/new" icon={ListChecks} title="Create task" description="Describe a browser job in plain language." />
              <QuickAction href="/dashboard/api-keys" icon={KeyRound} title="Connect LLM provider" description="Bring your own OpenAI, Anthropic, Gemini or more." />
            </CardContent>
          </Card>
          <AgentUsageCard data={a?.agents ?? []} agents={agents} loading={analytics.isPending} />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3 [&>*]:min-w-0">
        <div className="xl:col-span-2 [&>*]:h-full">
          <RecentSessionsCard />
        </div>
        <ActivityFeedCard />
      </div>
    </>
  );
}

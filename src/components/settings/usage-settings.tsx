"use client";

import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettings, useUpdateSettings } from "@/hooks/api/use-account";
import { useAnalytics, useOverviewStats } from "@/hooks/api/use-analytics";
import { formatCompact, formatNumber } from "@/lib/format";
import type { WorkspaceSettings } from "@/types";
import { FieldRow, SectionSkeleton, SettingsSection } from "./settings-section";

type Limits = WorkspaceSettings["limits"];

export function UsageSettings() {
  const { data, isPending, isError, refetch } = useSettings();
  if (isPending)
    return (
      <>
        <SectionSkeleton rows={2} />
        <SectionSkeleton rows={3} />
      </>
    );
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;
  return (
    <>
      <CurrentUsage limits={data.limits} />
      <LimitsForm saved={data.limits} />
    </>
  );
}

function Meter({ label, used, limit, format, loading, note }: { label: string; used: number; limit: number | null; format: (n: number) => string; loading?: boolean; note?: string }) {
  const pct = limit ? Math.min(100, (used / Math.max(1, limit)) * 100) : 0;
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-medium">{label}</span>
        {loading ? (
          <Skeleton className="h-4 w-28" />
        ) : (
          <span className="tabular-nums">
            {format(used)}
            {limit ? <span className="text-muted-foreground"> / {format(limit)}</span> : null}
          </span>
        )}
      </div>
      {limit ? <Progress value={loading ? 0 : pct} aria-label={`${label} usage`} /> : null}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function CurrentUsage({ limits }: { limits: Limits }) {
  const analytics = useAnalytics("30d");
  const overview = useOverviewStats();
  return (
    <SettingsSection title="Current usage" description="From real runs: tokens reported by your LLM providers in the last 30 days, and runs in progress now.">
      <div className="grid gap-6 md:grid-cols-2">
        <Meter
          label="LLM tokens (30 days)"
          used={analytics.data?.totalTokens ?? 0}
          limit={limits.monthlyTokenBudget}
          format={formatCompact}
          loading={analytics.isPending}
          note={limits.monthlyTokenBudget ? "The budget is a guide: runs aren't stopped when it's reached yet." : "No monthly budget set."}
        />
        <Meter
          label="Runs in progress"
          used={overview.data?.runningExecutions ?? 0}
          limit={limits.maxConcurrentExecutions}
          format={formatNumber}
          loading={overview.isPending}
          note="Extra runs wait in the queue until a slot frees up."
        />
      </div>
    </SettingsSection>
  );
}

function LimitsForm({ saved }: { saved: Limits }) {
  const update = useUpdateSettings();
  const [concurrent, setConcurrent] = useState(String(saved.maxConcurrentExecutions));
  const [minutes, setMinutes] = useState(String(Math.round(saved.maxExecutionTimeoutSeconds / 60)));
  const [budget, setBudget] = useState(saved.monthlyTokenBudget ? String(saved.monthlyTokenBudget) : "");

  const c = Number(concurrent);
  const m = Number(minutes);
  const b = budget.trim() === "" ? null : Number(budget);
  const errors = {
    concurrent: !Number.isInteger(c) || c < 1 || c > 1000 ? "Enter a whole number from 1" : undefined,
    minutes: !Number.isInteger(m) || m < 1 || m > 1440 ? "Enter whole minutes from 1 to 1440" : undefined,
    budget: b !== null && (!Number.isInteger(b) || b < 1000) ? "Leave empty, or at least 1,000 tokens" : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);
  const dirty = c !== saved.maxConcurrentExecutions || m * 60 !== saved.maxExecutionTimeoutSeconds || b !== saved.monthlyTokenBudget;

  const reset = (l: Limits) => {
    setConcurrent(String(l.maxConcurrentExecutions));
    setMinutes(String(Math.round(l.maxExecutionTimeoutSeconds / 60)));
    setBudget(l.monthlyTokenBudget ? String(l.monthlyTokenBudget) : "");
  };

  const save = () =>
    update.mutate(
      { limits: { maxConcurrentExecutions: c, maxExecutionTimeoutSeconds: m * 60, monthlyTokenBudget: b } },
      {
        onSuccess: (s) => {
          reset(s.limits);
          // The server caps limits at the platform maximum; say so if it did.
          if (s.limits.maxConcurrentExecutions < c || s.limits.maxExecutionTimeoutSeconds < m * 60) {
            toast.info("Limits saved, capped at the platform maximum");
          } else {
            toast.success("Limits saved");
          }
        },
      },
    );

  return (
    <SettingsSection
      title="Limits"
      description="Guardrails for every agent in this workspace. The platform's own maximums still apply."
      footer={
        <>
          <Button variant="ghost" disabled={!dirty || update.isPending} onClick={() => reset(saved)}>
            Discard
          </Button>
          <Button disabled={!dirty || invalid || update.isPending} onClick={save}>
            {update.isPending && <LoaderCircle className="animate-spin" />}
            Save limits
          </Button>
        </>
      }
    >
      <div className="divide-y">
        <FieldRow label="Concurrent runs" hint="How many tasks can run at the same time." htmlFor="lim-concurrent" error={errors.concurrent}>
          <Input id="lim-concurrent" type="number" min={1} inputMode="numeric" value={concurrent} onChange={(e) => setConcurrent(e.target.value)} aria-invalid={!!errors.concurrent} />
        </FieldRow>
        <FieldRow label="Maximum run time" hint="Runs that take longer are stopped. In minutes." htmlFor="lim-minutes" error={errors.minutes}>
          <Input id="lim-minutes" type="number" min={1} max={1440} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-invalid={!!errors.minutes} />
        </FieldRow>
        <FieldRow label="Monthly token budget" hint="Optional. Shown against usage above; not enforced yet." htmlFor="lim-budget" error={errors.budget}>
          <Input
            id="lim-budget"
            type="number"
            min={1000}
            inputMode="numeric"
            placeholder="No budget"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            aria-invalid={!!errors.budget}
          />
        </FieldRow>
      </div>
    </SettingsSection>
  );
}

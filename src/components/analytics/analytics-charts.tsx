"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AXIS_PROPS,
  ChartLegend,
  GRID_PROPS,
  makeTooltip,
  SERIES,
  STATUS_SERIES,
} from "@/components/charts/chart-kit";
import { formatCompact, formatDate, formatDuration, formatNumber, formatPercent } from "@/lib/format";
import type { DailyExecutionPoint } from "@/types";

const HEIGHT = 240;
const dayLabel = (iso: string) => formatDate(iso, "MMM d");
const CURSOR = { fill: "var(--foreground)", fillOpacity: 0.04 };

/* ------------------------------------------------ Daily executions (stacked) */

const DailyTip = makeTooltip<DailyExecutionPoint>((d) => {
  const total = d.succeeded + d.failed;
  return {
    title: formatDate(d.date, "EEE, MMM d"),
    rows: [
      { label: "Succeeded", value: formatNumber(d.succeeded), color: STATUS_SERIES.good },
      { label: "Failed", value: formatNumber(d.failed), color: STATUS_SERIES.critical },
      { label: "Total", value: `${formatNumber(total)} · ${formatPercent(total ? d.succeeded / total : 0)} ok` },
    ],
  };
});

export function DailyExecutionsChart({ data }: { data: DailyExecutionPoint[] }) {
  return (
    <div className="space-y-3">
      <ChartLegend
        items={[
          { label: "Succeeded", color: STATUS_SERIES.good },
          { label: "Failed", color: STATUS_SERIES.critical },
        ]}
      />
      <ResponsiveContainer width="100%" height={HEIGHT}>
        <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }} barCategoryGap="22%">
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={24} {...AXIS_PROPS} />
          <YAxis allowDecimals={false} width={44} {...AXIS_PROPS} />
          <Tooltip content={<DailyTip />} cursor={CURSOR} />
          <Bar dataKey="succeeded" name="Succeeded" stackId="runs" fill={STATUS_SERIES.good} stroke="var(--card)" strokeWidth={2} radius={[0, 0, 4, 4]} />
          <Bar dataKey="failed" name="Failed" stackId="runs" fill={STATUS_SERIES.critical} stroke="var(--card)" strokeWidth={2} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------ Token usage (area) */

const TokenTip = makeTooltip<DailyExecutionPoint>((d) => ({
  title: formatDate(d.date, "EEE, MMM d"),
  rows: [
    { label: "Tokens", value: formatNumber(d.tokens), color: SERIES[0] },
    { label: "Per run", value: formatCompact(Math.round(d.tokens / Math.max(1, d.succeeded + d.failed))) },
  ],
}));

export function TokenUsageChart({ data }: { data: DailyExecutionPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }}>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={24} {...AXIS_PROPS} />
        <YAxis tickFormatter={(v: number) => formatCompact(v)} width={44} {...AXIS_PROPS} />
        <Tooltip content={<TokenTip />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} />
        <Area
          type="monotone"
          dataKey="tokens"
          name="Tokens"
          stroke={SERIES[0]}
          strokeWidth={2}
          fill={SERIES[0]}
          fillOpacity={0.12}
          activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/* --------------------------------------------------- Avg duration (line) */

const DurationTip = makeTooltip<DailyExecutionPoint>((d) => ({
  title: formatDate(d.date, "EEE, MMM d"),
  rows: [{ label: "Avg duration", value: formatDuration(d.avgDurationSeconds), color: SERIES[0] }],
}));

export function DurationTrendChart({ data }: { data: DailyExecutionPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      <LineChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }}>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={24} {...AXIS_PROPS} />
        <YAxis tickFormatter={(v: number) => `${v}s`} width={44} domain={[0, "auto"]} {...AXIS_PROPS} />
        <Tooltip content={<DurationTip />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} />
        <Line
          type="monotone"
          dataKey="avgDurationSeconds"
          name="Avg duration"
          stroke={SERIES[0]}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

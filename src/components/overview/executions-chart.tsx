"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_PROPS, GRID_PROPS, makeTooltip, SERIES } from "@/components/charts/chart-kit";
import { formatDate, formatNumber } from "@/lib/format";
import type { DailyExecutionPoint } from "@/types";

interface Row {
  date: string;
  label: string;
  total: number;
  succeeded: number;
  failed: number;
}

const ExecutionsTooltip = makeTooltip<Row>((d) => ({
  title: formatDate(d.date, "EEE, MMM d"),
  rows: [
    { label: "Executions", value: formatNumber(d.total), color: SERIES[0] },
    { label: "Succeeded", value: formatNumber(d.succeeded) },
    { label: "Failed", value: formatNumber(d.failed) },
  ],
}));

/** Total task executions per day (single series; the card title names it). */
export function ExecutionsChart({ data }: { data: DailyExecutionPoint[] }) {
  const rows: Row[] = data.map((d) => ({
    date: d.date,
    label: formatDate(d.date, "MMM d"),
    total: d.succeeded + d.failed,
    succeeded: d.succeeded,
    failed: d.failed,
  }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={rows} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <defs>
          <linearGradient id="exec-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.22} />
            <stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="label" {...AXIS_PROPS} interval="preserveStartEnd" minTickGap={24} />
        <YAxis {...AXIS_PROPS} width={44} allowDecimals={false} />
        <Tooltip content={<ExecutionsTooltip />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3", strokeOpacity: 0.5 }} />
        <Area
          type="monotone"
          dataKey="total"
          stroke={SERIES[0]}
          strokeWidth={2}
          fill="url(#exec-fill)"
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

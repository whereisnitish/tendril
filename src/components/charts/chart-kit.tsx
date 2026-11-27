"use client";

/**
 * Shared chart primitives so every Recharts chart reads as one system:
 * recessive axes/grid, validated series colours, a consistent tooltip and
 * an HTML legend (identity is never conveyed by colour alone).
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Validated categorical palette for the dark surface, in fixed order. */
export const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"] as const;

/** Reserved status colours: only for success / failure encodings. */
export const STATUS_SERIES = { good: "var(--chart-good)", critical: "var(--chart-critical)" } as const;

export const AXIS_PROPS = {
  stroke: "var(--muted-foreground)",
  fontSize: 11,
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
} as const;

export const GRID_PROPS = { stroke: "var(--chart-grid)", vertical: false } as const;

export interface TooltipRow {
  label: string;
  value: ReactNode;
  color?: string;
}

export function ChartTooltipBox({ title, rows }: { title?: ReactNode; rows: TooltipRow[] }) {
  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl">
      {title && <div className="mb-1.5 font-medium text-foreground">{title}</div>}
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {r.color && <span className="size-2 rounded-[2px]" style={{ background: r.color }} />}
              {r.label}
            </span>
            <span className="font-medium text-foreground tabular-nums">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface RechartsTooltipProps<T> {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: T }>;
}

/**
 * Adapter for Recharts' `content` prop: receives the hovered datum and
 * renders our tooltip box.
 */
export function makeTooltip<T>(render: (datum: T) => { title?: ReactNode; rows: TooltipRow[] }) {
  function ChartTooltip({ active, payload }: RechartsTooltipProps<T>) {
    if (!active || !payload?.length) return null;
    const { title, rows } = render(payload[0].payload);
    return <ChartTooltipBox title={title} rows={rows} />;
  }
  return ChartTooltip;
}

export function ChartLegend({ items, className }: { items: { label: string; color: string }[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-[2px]" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

"use client";

import { ChartTooltipBox, SERIES } from "@/components/charts/chart-kit";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelName, providerInfo } from "@/lib/catalog";
import { formatCompact, formatNumber, formatPercent, formatUsd } from "@/lib/format";
import type { ProviderUsage } from "@/types";

/** Sorted horizontal bar list: one measure (executions), one hue. */
export function ProviderUsageList({ providers }: { providers: ProviderUsage[] }) {
  const total = providers.reduce((s, p) => s + p.executions, 0) || 1;
  const max = Math.max(1, ...providers.map((p) => p.executions));

  if (providers.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No provider usage in this range.</p>;

  return (
    <ul className="space-y-3">
      {providers.map((p) => (
        <li key={`${p.provider}:${p.model}`}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="group -mx-2 cursor-default rounded-md px-2 py-1 transition-colors hover:bg-muted/40" tabIndex={0}>
                <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <ProviderLogo provider={p.provider} size="xs" />
                    <span className="truncate font-medium">{modelName(p.provider, p.model)}</span>
                    <span className="hidden truncate text-xs text-muted-foreground sm:inline">{providerInfo(p.provider).name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatNumber(p.executions)}
                    <span className="ml-1.5 text-xs text-muted-foreground">{formatPercent(p.executions / total, 0)}</span>
                  </span>
                </div>
                <div className="h-2 rounded-full bg-foreground/[0.06]">
                  <div className="h-2 rounded-full transition-[width] duration-500" style={{ width: `${(p.executions / max) * 100}%`, background: SERIES[0] }} />
                </div>
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" className="border-0 bg-transparent p-0 shadow-none">
              <ChartTooltipBox
                title={`${providerInfo(p.provider).name} · ${modelName(p.provider, p.model)}`}
                rows={[
                  { label: "Executions", value: formatNumber(p.executions) },
                  { label: "Share", value: formatPercent(p.executions / total) },
                  { label: "Tokens", value: formatCompact(p.tokens) },
                  { label: "Est. cost", value: formatUsd(p.costUsd) },
                ]}
              />
            </TooltipContent>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

"use client";

import { CircleCheck, CircleX } from "lucide-react";
import { STATUS_SERIES } from "@/components/charts/chart-kit";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatNumber, formatPercent } from "@/lib/format";

/**
 * Success vs failure as a hero number plus a single proportional bar.
 * Two parts of a whole read better as a bar than a donut.
 */
export function SuccessRateCard({ succeeded, failed, loading }: { succeeded: number; failed: number; loading?: boolean }) {
  const total = succeeded + failed;
  const rate = total ? succeeded / total : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Success vs failure</CardTitle>
        <CardDescription>Last 14 days</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-between gap-6">
        {loading ? (
          <>
            <Skeleton className="h-10 w-28" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-12 w-full" />
          </>
        ) : (
          <>
            <div>
              <div className="text-4xl font-semibold tracking-tight tabular-nums">{formatPercent(rate)}</div>
              <p className="mt-1 text-sm text-muted-foreground">of {formatNumber(total)} executions succeeded</p>
            </div>
            <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${formatPercent(rate)} succeeded, ${formatPercent(1 - rate)} failed`}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="h-full rounded-l-full" style={{ width: `${rate * 100}%`, background: STATUS_SERIES.good }} />
                </TooltipTrigger>
                <TooltipContent>Succeeded · {formatNumber(succeeded)}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="h-full min-w-1 flex-1 rounded-r-full" style={{ background: STATUS_SERIES.critical }} />
                </TooltipTrigger>
                <TooltipContent>Failed · {formatNumber(failed)}</TooltipContent>
              </Tooltip>
            </div>
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-muted/50 p-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleCheck className="size-3.5 text-success" /> Succeeded
                </dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{formatNumber(succeeded)}</dd>
              </div>
              <div className="rounded-lg bg-muted/50 p-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleX className="size-3.5 text-destructive" /> Failed
                </dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{formatNumber(failed)}</dd>
              </div>
            </dl>
          </>
        )}
      </CardContent>
    </Card>
  );
}

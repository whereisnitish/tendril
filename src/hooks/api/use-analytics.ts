"use client";

import { useAppQuery } from "./use-app-query";
import { keepPreviousData } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import type { AnalyticsRange } from "@/types";

export function useOverviewStats() {
  return useAppQuery({ queryKey: qk.analytics.overview, queryFn: () => api.analytics.overview() });
}

export function useAnalytics(range: AnalyticsRange) {
  return useAppQuery({
    queryKey: qk.analytics.summary(range),
    queryFn: () => api.analytics.summary(range),
    placeholderData: keepPreviousData,
  });
}

export function useActivity(limit = 20) {
  return useAppQuery({ queryKey: [...qk.activity.all, limit], queryFn: () => api.activity.list(limit) });
}

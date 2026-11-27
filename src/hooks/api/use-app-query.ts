"use client";

import { useQuery, type DefaultError, type QueryKey, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * `useQuery` that is safe for streamed / selectively hydrated segments.
 *
 * With Cache Components, the layout and page hydrate as separate boundaries.
 * A query the app shell already resolved would otherwise give the page's first
 * client render data the server never had, causing a hydration mismatch.
 * While the calling component is hydrating we report the server state
 * (pending, no data); it re-renders with cached data right after. On
 * client-side navigation there is no hydration, so cached data shows at once.
 */
export function useAppQuery<TQueryFnData, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
): UseQueryResult<TData, TError> {
  const hydrated = useHydrated();
  const result = useQuery(options);
  if (hydrated) return result;
  return {
    ...result,
    data: undefined,
    error: null,
    status: "pending",
    isPending: true,
    isLoading: true,
    isSuccess: false,
    isError: false,
    isPlaceholderData: false,
  } as UseQueryResult<TData, TError>;
}

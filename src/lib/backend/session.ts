/**
 * The signed-in session as seen by data code outside React (the `api` services).
 *
 * AuthProvider publishes the access token and the selected workspace here.
 * `call()` waits until a session exists, sends the request, and on a 401
 * (token expired between refreshes) asks AuthProvider for a fresh token once.
 */
import { BackendError, backendRequest, type BackendRequest } from "./client";

interface State {
  token: string | null;
  workspaceId: string | null;
}

let state: State = { token: null, workspaceId: null };
let waiters: (() => void)[] = [];
let refresher: (() => Promise<string | null>) | null = null;

export function setBackendSession(token: string | null, workspaceId: string | null): void {
  state = { token, workspaceId };
  if (token && workspaceId) {
    const ready = waiters;
    waiters = [];
    ready.forEach((resolve) => resolve());
  }
}

export function setTokenRefresher(fn: (() => Promise<string | null>) | null): void {
  refresher = fn;
}

export function currentWorkspaceId(): string | null {
  return state.workspaceId;
}

export function currentToken(): string | null {
  return state.token;
}

function whenReady(): Promise<void> {
  if (state.token && state.workspaceId) return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}

export async function call<T>(path: string, init: BackendRequest = {}): Promise<T> {
  await whenReady();
  const workspaceId = state.workspaceId ?? undefined;
  try {
    return await backendRequest<T>(path, init, { token: state.token!, workspaceId });
  } catch (err) {
    if (!(err instanceof BackendError && err.status === 401) || !refresher) throw err;
    const fresh = await refresher();
    if (!fresh) throw err;
    return backendRequest<T>(path, init, { token: fresh, workspaceId });
  }
}

export const backend = {
  get: <T>(path: string, query?: BackendRequest["query"]) => call<T>(path, { method: "GET", query }),
  post: <T>(path: string, body: unknown = {}, extra: Omit<BackendRequest, "body" | "method"> = {}) => call<T>(path, { method: "POST", body, ...extra }),
  patch: <T>(path: string, body: unknown) => call<T>(path, { method: "PATCH", body }),
  delete: (path: string) => call<void>(path, { method: "DELETE" }),
};

/** Fetch every page of a paginated list endpoint (bounded). */
export async function getAll<T>(path: string, query: BackendRequest["query"] = {}, maxPages = 10): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await backend.get<{ items: T[]; total: number }>(path, { ...query, page, pageSize: 100 });
    items.push(...res.items);
    if (items.length >= res.total || res.items.length === 0) break;
  }
  return items;
}

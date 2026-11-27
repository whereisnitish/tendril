/**
 * Direct calls from the browser to the FastAPI backend, authenticated with the
 * short-lived access token from the session (see AuthProvider). Calls go
 * straight to the API (not through Next.js) so per-client rate limits apply
 * to the real client.
 */
import { config } from "@/lib/config";

export class BackendError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

export interface BackendRequest {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/** Messages for errors users can act on; everything else uses the backend's own message. */
const FRIENDLY: Record<string, string> = {
  rate_limited: "Too many requests. Wait a moment and try again.",
  conversation_busy: "The agent is still working on your last message. Wait for it, or stop it first.",
};

export const backendEnabled = config.apiBaseUrl !== "";

/** Absolute URL for a path the API returned relative to its origin (e.g. signed artifact URLs). */
export function backendUrl(pathFromOrigin: string): string {
  return new URL(pathFromOrigin, config.apiBaseUrl).toString();
}

export async function backendRequest<T>(
  path: string,
  { method, body, query, idempotencyKey, signal }: BackendRequest,
  auth: { token: string; workspaceId?: string },
): Promise<T> {
  const url = new URL(path.replace(/^\//, ""), config.apiBaseUrl.replace(/\/?$/, "/"));
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));

  let res: Response;
  try {
    res = await fetch(url, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${auth.token}`,
        ...(auth.workspaceId ? { "X-Workspace-Id": auth.workspaceId } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new BackendError(0, "network_error", "Can't reach the server. Check your connection and try again.");
  }

  if (res.status === 204) return undefined as T;
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const code = err?.code ?? "http_error";
    let message = FRIENDLY[code] ?? err?.message ?? `Request failed (${res.status})`;
    if (code === "validation_error" && Array.isArray(err?.details) && err.details[0]?.message) {
      message = String(err.details[0].message).replace(/^Value error,\s*/i, "");
    }
    throw new BackendError(res.status, code, message, err?.details);
  }
  return payload as T;
}

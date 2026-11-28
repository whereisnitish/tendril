/** Browser-side calls to the app's own /api/auth/* routes (never to the backend directly). */
import type { AuthErrorBody, MfaRequired, SessionPayload, SsoProvider } from "./types";

export class AuthRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "AuthRequestError";
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new AuthRequestError(0, "network_error", "You appear to be offline. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as T | AuthErrorBody | null;
  if (!res.ok) {
    const err = (data as AuthErrorBody | null)?.error;
    throw new AuthRequestError(res.status, err?.code ?? "http_error", err?.message ?? "Something went wrong. Try again.", err?.fields ?? {});
  }
  return data as T;
}

// One in-flight session request per tab: React may mount the provider twice
// and a refresh rotates the refresh token, so callers share the same promise.
let inflight: Promise<SessionPayload> | null = null;

export function fetchSession(): Promise<SessionPayload> {
  inflight ??= call<SessionPayload>("/api/auth/session").finally(() => {
    inflight = null;
  });
  return inflight;
}

export const authClient = {
  login: (body: { email: string; password: string }) => call<SessionPayload | MfaRequired>("/api/auth/login", { body }),
  /** Second step for accounts with two-factor authentication. */
  loginMfa: (code: string) => call<SessionPayload>("/api/auth/login/mfa", { body: { code } }),
  ssoProviders: () => call<SsoProvider[]>("/api/auth/sso/providers"),
  register: (body: { email: string; password: string; fullName: string; workspaceName?: string }) =>
    call<SessionPayload>("/api/auth/register", { body }),
  logout: () => call<{ ok: true }>("/api/auth/logout", { body: {} }),
  requestPasswordReset: (email: string) => call<{ ok: true }>("/api/auth/password-reset/request", { body: { email } }),
  confirmPasswordReset: (token: string, newPassword: string) =>
    call<{ ok: true }>("/api/auth/password-reset/confirm", { body: { token, newPassword } }),
};

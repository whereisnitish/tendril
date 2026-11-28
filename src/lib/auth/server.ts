/**
 * Server-side half of authentication. Only imported by the /api/auth/* route
 * handlers: the browser never talks to the auth backend directly, so the
 * refresh token can live in an httpOnly cookie that page scripts can't read.
 *
 * BACKEND_API_URL  FastAPI base URL including the version prefix, e.g.
 *                  http://localhost:8080/api/v1. Required: without it nothing works.
 */
import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, MFA_COOKIE, REFRESH_COOKIE, SSO_COOKIE } from "./constants";
import type { AuthErrorBody, AuthUser, AuthWorkspace, SessionPayload } from "./types";

const BACKEND_API_URL = (process.env.BACKEND_API_URL ?? "").replace(/\/+$/, "");

export const authEnabled = BACKEND_API_URL !== "";

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface BackendAuthResponse {
  user: AuthUser;
  workspaces: AuthWorkspace[];
  tokens: TokenPair;
}

/** Returned instead of tokens when the account has two-factor authentication. */
export interface BackendMfaChallenge {
  mfaRequired: true;
  mfaToken: string;
  userEmail: string;
}

export function isMfaChallenge(value: BackendAuthResponse | BackendMfaChallenge): value is BackendMfaChallenge {
  return (value as BackendMfaChallenge).mfaRequired === true;
}

/** An error from the backend, already reduced to what the UI may show. */
export class BackendError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Backend field names (snake_case in `loc`) → form field names. */
const FIELD_NAMES: Record<string, string> = {
  email: "email",
  password: "password",
  full_name: "fullName",
  fullName: "fullName",
  workspace_name: "workspaceName",
  workspaceName: "workspaceName",
  new_password: "password",
  newPassword: "password",
  token: "token",
  code: "code",
};

function cleanMessage(msg: string): string {
  // Pydantic prefixes custom validator messages with "Value error, ".
  return msg.replace(/^Value error,\s*/i, "");
}

export async function backend<T>(
  path: string,
  init: { method?: string; body?: unknown; accessToken?: string; workspaceId?: string } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BACKEND_API_URL}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        Accept: "application/json",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(init.accessToken ? { Authorization: `Bearer ${init.accessToken}` } : {}),
        ...(init.workspaceId ? { "X-Workspace-Id": init.workspaceId } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new BackendError(503, "backend_unavailable", "Can't reach the server right now. Try again in a moment.");
  }

  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;

  let payload: { error?: { code?: string; message?: string; details?: unknown } } | undefined;
  try {
    payload = await res.json();
  } catch {
    payload = undefined;
  }
  const code = payload?.error?.code ?? "http_error";
  let message = payload?.error?.message ?? "Something went wrong. Try again.";
  let fields: Record<string, string> | undefined;

  if (code === "validation_error" && Array.isArray(payload?.error?.details)) {
    fields = {};
    for (const d of payload.error.details as { loc?: unknown[]; message?: string }[]) {
      const key = FIELD_NAMES[String(d.loc?.at(-1) ?? "")];
      if (key && d.message && !fields[key]) fields[key] = cleanMessage(d.message);
    }
    message = Object.values(fields)[0] ?? "Some fields are invalid.";
  } else if (code === "rate_limited") {
    message = "Too many attempts. Wait a minute and try again.";
  } else if (res.status >= 500) {
    message = "The server hit an error. Try again in a moment.";
  }
  throw new BackendError(res.status, code, message, fields);
}

// Secure cookies by default in production. COOKIE_SECURE=false allows plain-HTTP
// self-hosting (e.g. the Docker Compose quick start opened from another machine).
const isProd = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : process.env.NODE_ENV === "production";

function cookieOptions(expiresAt: string) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(expiresAt),
  };
}

export function setSessionCookies(res: NextResponse, tokens: TokenPair): void {
  res.cookies.set(ACCESS_COOKIE, tokens.accessToken, cookieOptions(tokens.accessTokenExpiresAt));
  res.cookies.set(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(tokens.refreshTokenExpiresAt));
}

export function clearSessionCookies(res: NextResponse): void {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE]) {
    res.cookies.set(name, "", { httpOnly: true, secure: isProd, sameSite: "lax", path: "/", maxAge: 0 });
  }
}

export function sessionPayload(user: AuthUser, workspaces: AuthWorkspace[], tokens: Pick<TokenPair, "accessToken" | "accessTokenExpiresAt">): SessionPayload {
  return { mode: "backend", user, workspaces, accessToken: tokens.accessToken, accessTokenExpiresAt: tokens.accessTokenExpiresAt };
}

export function errorResponse(err: unknown): NextResponse<AuthErrorBody> {
  if (err instanceof BackendError) {
    return NextResponse.json({ error: { code: err.code, message: err.message, fields: err.fields } }, { status: err.status });
  }
  console.error("auth route failed", err instanceof Error ? err.message : "unknown error");
  return NextResponse.json({ error: { code: "internal_error", message: "Something went wrong. Try again." } }, { status: 500 });
}

export function notConfiguredResponse(): NextResponse<AuthErrorBody> {
  return NextResponse.json(
    { error: { code: "auth_not_configured", message: "Sign-in isn't available: BACKEND_API_URL is not configured." } },
    { status: 503 },
  );
}

/**
 * CSRF guard for cookie-authenticated POSTs. SameSite=Lax already stops
 * cross-site form posts from carrying the cookies; this rejects any request
 * whose Origin isn't this app as a second line of defence.
 */
export function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") === "same-origin";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function forbiddenOrigin(): NextResponse<AuthErrorBody> {
  return NextResponse.json({ error: { code: "bad_origin", message: "Request origin not allowed." } }, { status: 403 });
}

/** Reads a JSON body, returning {} for an empty or malformed one (the backend validates fields). */
export async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function pick(body: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k in body).map((k) => [k, body[k]]));
}

// ----------------------------------------------------------------- two-factor and single sign-on cookies

/** Holds the challenge token between the password step and the code step (5 minutes). */
export function setMfaCookie(res: NextResponse, token: string): void {
  res.cookies.set(MFA_COOKIE, token, { httpOnly: true, secure: isProd, sameSite: "lax", path: "/api/auth", maxAge: 300 });
}

export function clearMfaCookie(res: NextResponse): void {
  res.cookies.set(MFA_COOKIE, "", { httpOnly: true, secure: isProd, sameSite: "lax", path: "/api/auth", maxAge: 0 });
}

/** `state` + where to go afterwards, pinned to this browser for the SSO round trip (10 minutes). */
export function setSsoCookie(res: NextResponse, value: { state: string; next: string }): void {
  res.cookies.set(SSO_COOKIE, JSON.stringify(value), { httpOnly: true, secure: isProd, sameSite: "lax", path: "/api/auth/sso", maxAge: 600 });
}

export function readSsoCookie(req: NextRequest): { state: string; next: string } | null {
  try {
    const parsed = JSON.parse(req.cookies.get(SSO_COOKIE)?.value ?? "");
    return typeof parsed?.state === "string" && typeof parsed?.next === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function clearSsoCookie(res: NextResponse): void {
  res.cookies.set(SSO_COOKIE, "", { httpOnly: true, secure: isProd, sameSite: "lax", path: "/api/auth/sso", maxAge: 0 });
}

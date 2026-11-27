import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/constants";
import {
  authEnabled,
  backend,
  BackendError,
  clearSessionCookies,
  errorResponse,
  sessionPayload,
  setSessionCookies,
  type TokenPair,
} from "@/lib/auth/server";
import type { AuthUser, AuthWorkspace, SessionPayload } from "@/lib/auth/types";

async function profile(accessToken: string) {
  const [user, workspaces] = await Promise.all([
    backend<AuthUser>("/users/me", { accessToken }),
    backend<AuthWorkspace[]>("/workspaces", { accessToken }),
  ]);
  return { user, workspaces };
}

function decodeExpiry(jwt: string): string {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")) as { exp?: number };
    if (payload.exp) return new Date(payload.exp * 1000).toISOString();
  } catch {
    // fall through
  }
  return new Date(Date.now() + 60_000).toISOString();
}

/**
 * Current session. Uses the access-token cookie while it's valid (no refresh
 * call, so no rate-limit cost), and rotates the refresh token only when needed.
 */
export async function GET(req: NextRequest) {
  if (!authEnabled) return NextResponse.json<SessionPayload>({ mode: "unconfigured" });

  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;

  if (access) {
    try {
      const { user, workspaces } = await profile(access);
      return NextResponse.json(sessionPayload(user, workspaces, { accessToken: access, accessTokenExpiresAt: decodeExpiry(access) }));
    } catch (err) {
      // An expired/invalid access token falls through to a refresh; anything else is a real error.
      if (!(err instanceof BackendError && err.status === 401)) return errorResponse(err);
    }
  }

  if (!refresh) {
    const res = NextResponse.json({ error: { code: "unauthenticated", message: "Not signed in." } }, { status: 401 });
    clearSessionCookies(res);
    return res;
  }

  try {
    const tokens = await backend<TokenPair>("/auth/refresh", { body: { refreshToken: refresh } });
    const { user, workspaces } = await profile(tokens.accessToken);
    const res = NextResponse.json(sessionPayload(user, workspaces, tokens));
    setSessionCookies(res, tokens);
    return res;
  } catch (err) {
    const res = errorResponse(err);
    // Only a definitive "this session is over" clears the cookies; an outage or
    // rate limit must not sign the user out.
    if (err instanceof BackendError && err.status === 401) clearSessionCookies(res);
    return res;
  }
}

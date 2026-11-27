import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth/constants";
import { authEnabled, backend, BackendError, clearSessionCookies, forbiddenOrigin, isSameOrigin, type TokenPair } from "@/lib/auth/server";

/** Revokes the refresh-token family on the backend, then clears the cookies no matter what. */
export async function POST(req: NextRequest) {
  if (authEnabled && !isSameOrigin(req)) return forbiddenOrigin();

  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  if (!authEnabled) return res;

  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  let access = req.cookies.get(ACCESS_COOKIE)?.value;
  if (!refresh) return res;

  try {
    if (!access) {
      access = (await backend<TokenPair>("/auth/refresh", { body: { refreshToken: refresh } })).accessToken;
    }
    try {
      await backend("/auth/logout", { body: { refreshToken: refresh }, accessToken: access });
    } catch (err) {
      // The access token expired between page load and click: refresh once and retry.
      if (!(err instanceof BackendError && err.status === 401)) throw err;
      const tokens = await backend<TokenPair>("/auth/refresh", { body: { refreshToken: refresh } });
      await backend("/auth/logout", { body: { refreshToken: tokens.refreshToken }, accessToken: tokens.accessToken });
    }
  } catch (err) {
    // The cookies are cleared either way; the server-side session expires on its own.
    console.warn("backend logout failed", err instanceof BackendError ? err.code : "unknown");
  }
  return res;
}

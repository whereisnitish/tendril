import { NextResponse, type NextRequest } from "next/server";
import {
  authEnabled,
  backend,
  BackendError,
  type BackendAuthResponse,
  type BackendMfaChallenge,
  clearSsoCookie,
  isMfaChallenge,
  readSsoCookie,
  setMfaCookie,
  setSessionCookies,
} from "@/lib/auth/server";

/**
 * Where the provider sends the browser back. `state` must match the cookie set by
 * /start in this same browser (stops login CSRF); the backend then checks it again
 * (single use) and exchanges the code.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/auth/sso/[provider]/callback">) {
  const { provider } = await ctx.params;
  const params = req.nextUrl.searchParams;
  const pending = readSsoCookie(req);

  const toLogin = (extra: Record<string, string>) => {
    const url = new URL("/login", req.url);
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    if (pending?.next && pending.next !== "/dashboard") url.searchParams.set("next", pending.next);
    return url;
  };
  const fail = (code: string) => {
    const res = NextResponse.redirect(toLogin({ sso_error: code }));
    clearSsoCookie(res);
    return res;
  };

  if (!authEnabled) return fail("sso_failed");
  if (params.get("error")) return fail(params.get("error") === "access_denied" ? "sso_cancelled" : "sso_failed");
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state || !pending || pending.state !== state) return fail("sso_state_invalid");

  try {
    const auth = await backend<BackendAuthResponse | BackendMfaChallenge>(`/auth/sso/${encodeURIComponent(provider)}/callback`, {
      body: { code, state },
    });
    if (isMfaChallenge(auth)) {
      const res = NextResponse.redirect(toLogin({ mfa: "1" }));
      setMfaCookie(res, auth.mfaToken);
      clearSsoCookie(res);
      return res;
    }
    const res = NextResponse.redirect(new URL(pending.next, req.url));
    setSessionCookies(res, auth.tokens);
    clearSsoCookie(res);
    return res;
  } catch (err) {
    return fail(err instanceof BackendError ? err.code : "sso_failed");
  }
}

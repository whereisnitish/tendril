import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/constants";
import { authEnabled, backend, BackendError, setSsoCookie } from "@/lib/auth/server";

/** Starts single sign-on: remember `state` in this browser, then send it to the provider. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/auth/sso/[provider]/start">) {
  const { provider } = await ctx.params;
  const next = safeNextPath(req.nextUrl.searchParams.get("next"));
  if (!authEnabled) return NextResponse.redirect(new URL("/login", req.url));
  try {
    const { authorizationUrl, state } = await backend<{ authorizationUrl: string; state: string }>(
      `/auth/sso/${encodeURIComponent(provider)}/authorize`,
      { body: {} },
    );
    const res = NextResponse.redirect(authorizationUrl);
    setSsoCookie(res, { state, next });
    return res;
  } catch (err) {
    const url = new URL("/login", req.url);
    url.searchParams.set("sso_error", err instanceof BackendError ? err.code : "sso_failed");
    return NextResponse.redirect(url);
  }
}

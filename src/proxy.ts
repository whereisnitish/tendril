import { NextResponse, type NextRequest } from "next/server";
import { REFRESH_COOKIE } from "@/lib/auth/constants";

/**
 * Optimistic route protection: a cookie-presence check only, so it stays fast.
 * The real check happens when the dashboard loads the session (/api/auth/session)
 * and on every backend call; an invalid cookie is cleared there and the user is
 * sent back to /login (which explains the problem if BACKEND_API_URL is missing).
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const signedIn = req.cookies.has(REFRESH_COOKIE);

  if (pathname.startsWith("/dashboard") && !signedIn) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  // Signed-in users don't need the login/sign-up pages. Reset links stay reachable.
  if ((pathname === "/login" || pathname === "/signup") && signedIn) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/login", "/signup"],
};

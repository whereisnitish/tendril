import { NextResponse, type NextRequest } from "next/server";
import { MFA_COOKIE } from "@/lib/auth/constants";
import {
  authEnabled,
  backend,
  BackendError,
  type BackendAuthResponse,
  clearMfaCookie,
  errorResponse,
  forbiddenOrigin,
  isSameOrigin,
  notConfiguredResponse,
  readJson,
  sessionPayload,
  setSessionCookies,
} from "@/lib/auth/server";

/** Second sign-in step: trade the challenge (httpOnly cookie) and a code for a session. */
export async function POST(req: NextRequest) {
  if (!authEnabled) return notConfiguredResponse();
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const mfaToken = req.cookies.get(MFA_COOKIE)?.value;
  if (!mfaToken) {
    return NextResponse.json({ error: { code: "mfa_expired", message: "That took too long. Sign in again." } }, { status: 401 });
  }
  const { code } = await readJson(req);
  try {
    const auth = await backend<BackendAuthResponse>("/auth/login/mfa", { body: { mfaToken, code } });
    const res = NextResponse.json(sessionPayload(auth.user, auth.workspaces, auth.tokens));
    setSessionCookies(res, auth.tokens);
    clearMfaCookie(res);
    return res;
  } catch (err) {
    const res = errorResponse(err);
    // A finished, expired or locked challenge can't be retried: start over.
    if (err instanceof BackendError && ["invalid_token", "token_expired", "mfa_too_many_attempts"].includes(err.code)) clearMfaCookie(res);
    return res;
  }
}

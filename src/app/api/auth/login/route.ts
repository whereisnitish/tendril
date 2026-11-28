import { NextResponse, type NextRequest } from "next/server";
import {
  authEnabled,
  backend,
  type BackendAuthResponse,
  type BackendMfaChallenge,
  notConfiguredResponse,
  errorResponse,
  forbiddenOrigin,
  isMfaChallenge,
  isSameOrigin,
  pick,
  readJson,
  sessionPayload,
  setMfaCookie,
  setSessionCookies,
} from "@/lib/auth/server";

export async function POST(req: NextRequest) {
  if (!authEnabled) return notConfiguredResponse();
  if (!isSameOrigin(req)) return forbiddenOrigin();
  try {
    const body = pick(await readJson(req), ["email", "password"]);
    const auth = await backend<BackendAuthResponse | BackendMfaChallenge>("/auth/login", { body });
    if (isMfaChallenge(auth)) {
      // Two-factor: the challenge stays in an httpOnly cookie; the page only learns a code is needed.
      const res = NextResponse.json({ mfaRequired: true, email: auth.userEmail });
      setMfaCookie(res, auth.mfaToken);
      return res;
    }
    const res = NextResponse.json(sessionPayload(auth.user, auth.workspaces, auth.tokens));
    setSessionCookies(res, auth.tokens);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

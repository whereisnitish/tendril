import { NextResponse, type NextRequest } from "next/server";
import {
  authEnabled,
  backend,
  type BackendAuthResponse,
  notConfiguredResponse,
  errorResponse,
  forbiddenOrigin,
  isSameOrigin,
  pick,
  readJson,
  sessionPayload,
  setSessionCookies,
} from "@/lib/auth/server";

export async function POST(req: NextRequest) {
  if (!authEnabled) return notConfiguredResponse();
  if (!isSameOrigin(req)) return forbiddenOrigin();
  try {
    const body = pick(await readJson(req), ["email", "password"]);
    const auth = await backend<BackendAuthResponse>("/auth/login", { body });
    const res = NextResponse.json(sessionPayload(auth.user, auth.workspaces, auth.tokens));
    setSessionCookies(res, auth.tokens);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

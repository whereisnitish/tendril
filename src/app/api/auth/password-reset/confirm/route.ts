import { NextResponse, type NextRequest } from "next/server";
import {
  authEnabled,
  backend,
  clearSessionCookies,
  notConfiguredResponse,
  errorResponse,
  forbiddenOrigin,
  isSameOrigin,
  pick,
  readJson,
} from "@/lib/auth/server";

export async function POST(req: NextRequest) {
  if (!authEnabled) return notConfiguredResponse();
  if (!isSameOrigin(req)) return forbiddenOrigin();
  try {
    await backend("/auth/password-reset/confirm", { body: pick(await readJson(req), ["token", "newPassword"]) });
    // The backend revokes every session on reset; drop any stale cookies here too.
    const res = NextResponse.json({ ok: true });
    clearSessionCookies(res);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

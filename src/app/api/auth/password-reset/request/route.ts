import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, backend, notConfiguredResponse, errorResponse, forbiddenOrigin, isSameOrigin, pick, readJson } from "@/lib/auth/server";

export async function POST(req: NextRequest) {
  if (!authEnabled) return notConfiguredResponse();
  if (!isSameOrigin(req)) return forbiddenOrigin();
  try {
    // The backend answers the same way whether or not the account exists.
    await backend("/auth/password-reset/request", { body: pick(await readJson(req), ["email"]) });
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
}

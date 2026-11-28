import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE } from "@/lib/auth/constants";
import { authEnabled, backend, forbiddenOrigin, isSameOrigin, readJson } from "@/lib/auth/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Closes a chat's kept browser when its page is closed or reloaded. Called with
 * `navigator.sendBeacon`, which can't set an Authorization header, so it comes
 * here (same origin, with the access-token cookie) and is forwarded to the API.
 * Best effort: if it fails, the browser closes on its own once idle.
 */
export async function POST(req: NextRequest) {
  if (!authEnabled) return new NextResponse(null, { status: 204 });
  if (!isSameOrigin(req)) return forbiddenOrigin();
  const token = req.cookies.get(ACCESS_COOKIE)?.value;
  const { conversationId, workspaceId } = await readJson(req);
  if (!token || typeof conversationId !== "string" || !UUID.test(conversationId) || typeof workspaceId !== "string" || !UUID.test(workspaceId)) {
    return new NextResponse(null, { status: 204 });
  }
  try {
    await backend(`/conversations/${conversationId}/browser/close`, { body: {}, accessToken: token, workspaceId });
  } catch {
    // Nothing to tell an unloading page; the idle timeout closes it anyway.
  }
  return new NextResponse(null, { status: 204 });
}

import { NextResponse } from "next/server";
import { authEnabled, backend } from "@/lib/auth/server";
import type { SsoProvider } from "@/lib/auth/types";

/** Single sign-on buttons to show. Empty when none are configured or the backend is unreachable. */
export async function GET() {
  if (!authEnabled) return NextResponse.json([]);
  try {
    return NextResponse.json(await backend<SsoProvider[]>("/auth/sso/providers"));
  } catch {
    return NextResponse.json([]);
  }
}

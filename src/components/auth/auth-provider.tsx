"use client";

import { RotateCw, ServerCrash } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useAppQuery } from "@/hooks/api/use-app-query";
import { AuthRequestError, authClient, fetchSession } from "@/lib/auth/client";
import type { SessionPayload } from "@/lib/auth/types";
import { setBackendSession, setTokenRefresher } from "@/lib/backend/session";
import { useUiStore } from "@/stores/ui-store";

type BackendSession = Extract<SessionPayload, { mode: "backend" }>;

interface AuthContextValue {
  /** "loading" until the backend confirmed the session; "misconfigured" when no backend URL is set. */
  status: "loading" | "signed-in" | "misconfigured";
  session: BackendSession | null;
  /** The workspace all data calls are scoped to. */
  workspaceId: string | null;
  role: BackendSession["workspaces"][number]["role"] | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const sessionQueryKey = ["auth", "session"] as const;

/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 60_000;

const isUnauthenticated = (err: unknown) => err instanceof AuthRequestError && err.status === 401;

/**
 * Verifies and keeps alive the signed-in session for the dashboard. The proxy
 * only checks that a session cookie exists; this confirms it with the backend,
 * refreshes the access token before it expires, and sends the user to /login
 * once the session is no longer valid.
 *
 * Children always render (the page shell is prerendered and navigations stay
 * instant); account-specific UI reads `status`/`session` and fills in when ready.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();

  const query = useAppQuery({
    queryKey: sessionQueryKey,
    queryFn: fetchSession,
    staleTime: Infinity,
    // An expired session is final; network blips and 5xx get a couple of retries.
    retry: (count, err) => !isUnauthenticated(err) && count < 2,
    refetchInterval: (q) => {
      const data = q.state.data;
      // Not verified yet because the server was unreachable: keep trying.
      if (!data) return q.state.error && !isUnauthenticated(q.state.error) ? 30_000 : false;
      if (data.mode !== "backend") return false;
      return Math.max(new Date(data.accessTokenExpiresAt).getTime() - Date.now() - REFRESH_MARGIN_MS, 5_000);
    },
    refetchIntervalInBackground: true,
  });

  const expired = isUnauthenticated(query.error);
  useEffect(() => {
    if (!expired) return;
    // Read at redirect time (not via usePathname, which would block prerendering the shell).
    const next = `${window.location.pathname}${window.location.search}`;
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [expired, router]);

  const signOut = useCallback(async () => {
    try {
      await authClient.logout();
    } finally {
      // Deliberately a full page load (not router.replace): it drops every cached
      // query and in-memory token of the signed-out user in one step.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    }
  }, []);

  const data = expired ? undefined : query.data;
  const session = data?.mode === "backend" ? data : null;

  // The selected workspace (remembered per browser), falling back to the first one.
  const preferred = useUiStore((s) => s.workspaceId);
  const workspace = session ? (session.workspaces.find((w) => w.id === preferred) ?? session.workspaces[0] ?? null) : null;
  const workspaceId = workspace?.id ?? null;

  // Publish the token + workspace to the data layer (src/lib/backend/session.ts).
  const qc = useQueryClient();
  const previousWorkspace = useRef<string | null>(null);
  useEffect(() => {
    setBackendSession(session?.accessToken ?? null, workspaceId);
    if (previousWorkspace.current && workspaceId && previousWorkspace.current !== workspaceId) {
      // Another workspace: everything cached belongs to the old one.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== sessionQueryKey[0] });
    }
    previousWorkspace.current = workspaceId;
  }, [session?.accessToken, workspaceId, qc]);
  useEffect(() => {
    setTokenRefresher(async () => {
      try {
        const fresh = await qc.fetchQuery<SessionPayload>({ queryKey: sessionQueryKey, queryFn: fetchSession, staleTime: 0 });
        return fresh.mode === "backend" ? fresh.accessToken : null;
      } catch {
        return null;
      }
    });
    return () => setTokenRefresher(null);
  }, [qc]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: !data ? "loading" : data.mode === "unconfigured" ? "misconfigured" : "signed-in",
      session,
      workspaceId,
      role: workspace?.role ?? null,
      signOut,
    }),
    [data, session, workspaceId, workspace?.role, signOut],
  );

  // Couldn't verify the session (server down): say so, keep retrying in the background.
  const unreachable = query.isError && !expired && !query.data;

  return (
    <AuthContext value={value}>
      {unreachable && (
        <div role="alert" className="sticky top-0 z-50 flex items-center justify-center gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm">
          <ServerCrash className="size-4 shrink-0 text-destructive" />
          <span className="min-w-0">Can&apos;t reach the server to verify your session. Retrying automatically.</span>
          <Button size="xs" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
            <RotateCw className={query.isFetching ? "animate-spin" : undefined} /> Retry
          </Button>
        </div>
      )}
      {data?.mode === "unconfigured" ? <Misconfigured /> : children}
    </AuthContext>
  );
}

function Misconfigured() {
  return (
    <div className="flex min-h-svh items-center justify-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <ServerCrash className="mx-auto size-6 text-muted-foreground" />
        <h1 className="text-lg font-semibold">The backend isn&apos;t configured</h1>
        <p className="text-sm text-muted-foreground">
          Set <code className="rounded bg-muted px-1 text-xs">BACKEND_API_URL</code>, <code className="rounded bg-muted px-1 text-xs">NEXT_PUBLIC_API_BASE_URL</code> and{" "}
          <code className="rounded bg-muted px-1 text-xs">NEXT_PUBLIC_WS_URL</code> for this app, then restart it. See the README.
        </p>
      </div>
    </div>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

"use client";

import { KeyRound } from "lucide-react";
import { useAppQuery } from "@/hooks/api/use-app-query";
import { authClient } from "@/lib/auth/client";
import type { SsoProvider } from "@/lib/auth/types";

/** Messages for `?sso_error=` after a failed single sign-on round trip. */
export const SSO_ERRORS: Record<string, string> = {
  sso_cancelled: "Sign-in was cancelled.",
  sso_state_invalid: "That sign-in attempt expired. Try again.",
  sso_email_unverified: "Your account there has no verified email address, so it can't be used to sign in.",
  sso_signup_disabled: "There's no account for that email here. Ask an admin to invite you.",
  sso_provider_not_found: "That sign-in method isn't enabled.",
  account_disabled: "This account is disabled.",
};

export function ssoErrorMessage(code: string): string {
  return SSO_ERRORS[code] ?? "Single sign-on didn't work. Try again, or use your email and password.";
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4 fill-current">
      <path d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2.1c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

function ProviderIcon({ id }: { id: string }) {
  if (id === "google") return <GoogleMark />;
  if (id === "github") return <GitHubMark />;
  return <KeyRound className="size-4" />;
}

/**
 * "Continue with …" buttons for the single sign-on methods the server has enabled.
 * Renders nothing when there are none. Each is a full-page navigation to the
 * provider (through /api/auth/sso/{id}/start).
 */
export function SsoButtons({ next }: { next: string }) {
  const { data: providers = [] } = useAppQuery<SsoProvider[]>({
    queryKey: ["auth", "sso-providers"],
    queryFn: () => authClient.ssoProviders(),
    staleTime: 5 * 60_000,
  });
  if (providers.length === 0) return null;

  const query = next === "/dashboard" ? "" : `?next=${encodeURIComponent(next)}`;
  return (
    <div className="mb-6 space-y-4">
      <div className="grid gap-2">
        {providers.map((p) => (
          <a
            key={p.id}
            href={`/api/auth/sso/${encodeURIComponent(p.id)}/start${query}`}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-background text-sm font-medium transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50"
          >
            <ProviderIcon id={p.id} />
            Continue with {p.name}
          </a>
        ))}
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

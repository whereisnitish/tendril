/**
 * Cookie names shared by the proxy (route protection) and the auth route
 * handlers. Kept free of server-only imports so `src/proxy.ts` can use it.
 */
export const ACCESS_COOKIE = "al_access";
export const REFRESH_COOKIE = "al_refresh";
/** Second sign-in step (two-factor): the short-lived challenge token, never readable by page scripts. */
export const MFA_COOKIE = "al_mfa";
/** Single sign-on in progress: `state` and the post-login path, bound to this browser. */
export const SSO_COOKIE = "al_sso";

/** Pages that are only useful when signed out. */
export const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password"] as const;

/** Only same-site relative paths are accepted as post-login destinations (no open redirects). */
export function safeNextPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (AUTH_PAGES.some((p) => value === p || value.startsWith(`${p}?`) || value.startsWith(`${p}/`))) return fallback;
  return value;
}

/** Mirrors the backend password policy (app/schemas/auth.py) for instant feedback. */
export const PASSWORD_RULES = [
  { id: "length", label: "At least 10 characters", test: (v: string) => v.length >= 10 },
  { id: "case", label: "Upper- and lowercase letters", test: (v: string) => v.toLowerCase() !== v && v.toUpperCase() !== v },
  { id: "digit", label: "At least one number", test: (v: string) => /\d/.test(v) },
] as const;

export function passwordIsValid(v: string): boolean {
  return v.length <= 128 && PASSWORD_RULES.every((r) => r.test(v));
}

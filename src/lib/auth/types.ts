/** Shapes shared by the auth route handlers (server) and the auth UI (client). */

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  hasPassword: boolean;
  mfaEnabled: boolean;
  emailNotifications: boolean;
}

/** Password (or SSO) accepted, but the account has two-factor authentication: ask for a code. */
export interface MfaRequired {
  mfaRequired: true;
  email: string;
}

export interface SsoProvider {
  id: string;
  name: string;
}

export interface AuthWorkspace {
  id: string;
  name: string;
  slug: string;
  plan: string;
  role: "owner" | "admin" | "member";
}

/**
 * What the browser learns about the session. The refresh token is never part
 * of it: it lives only in an httpOnly cookie. The short-lived access token is
 * returned so client code can call the API and authenticate WebSockets.
 */
export type SessionPayload =
  | {
      mode: "backend";
      user: AuthUser;
      workspaces: AuthWorkspace[];
      accessToken: string;
      accessTokenExpiresAt: string;
    }
  /** No backend configured (BACKEND_API_URL unset): nothing can work. */
  | { mode: "unconfigured" };

/** Error body returned by every /api/auth/* route. */
export interface AuthErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level messages keyed by form field name, when the backend reported them. */
    fields?: Record<string, string>;
  };
}

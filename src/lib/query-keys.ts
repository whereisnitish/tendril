import type { ExecutionQuery } from "@/lib/api/types";
import type { AnalyticsRange, TaskQuery } from "@/types";

/** Central query-key factory so invalidation stays consistent. */
export const qk = {
  agents: {
    all: ["agents"] as const,
    detail: (id: string) => ["agents", id] as const,
  },
  tasks: {
    all: ["tasks"] as const,
    list: (q: TaskQuery) => ["tasks", "list", q] as const,
    detail: (id: string) => ["tasks", "detail", id] as const,
  },
  workflows: { all: ["workflows"] as const },
  sessions: {
    all: ["sessions"] as const,
    list: ["sessions", "list"] as const,
    detail: (id: string) => ["sessions", "detail", id] as const,
  },
  executions: {
    all: ["executions"] as const,
    list: (q: ExecutionQuery) => ["executions", "list", q] as const,
    detail: (id: string) => ["executions", "detail", id] as const,
  },
  credentials: { all: ["credentials"] as const },
  integrations: { all: ["integrations"] as const },
  analytics: {
    overview: ["analytics", "overview"] as const,
    summary: (range: AnalyticsRange) => ["analytics", "summary", range] as const,
  },
  activity: { all: ["activity"] as const },
  notifications: { all: ["notifications"] as const },
  team: { all: ["team"] as const },
  settings: { all: ["settings"] as const },
  account: {
    me: ["account", "me"] as const,
    workspaces: ["account", "workspaces"] as const,
    mfa: ["account", "mfa"] as const,
    identities: ["account", "identities"] as const,
  },
};

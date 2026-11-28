/** Shapes returned by the FastAPI backend (camelCase JSON). Only the fields the UI uses. */

export type RunStatus = "queued" | "running" | "paused" | "waiting_for_approval" | "completed" | "failed" | "cancelled";

export const ACTIVE_RUN_STATUSES: RunStatus[] = ["queued", "running", "paused", "waiting_for_approval"];
export const isRunActive = (s: RunStatus | null | undefined): boolean => !!s && ACTIVE_RUN_STATUSES.includes(s);

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BackendAgent {
  id: string;
  name: string;
  description: string;
  icon: "bot" | "search" | "shopping-cart" | "chart" | "file-text" | "globe" | "mail" | "shield" | "database" | "zap";
  color: "violet" | "blue" | "emerald" | "amber" | "rose" | "cyan";
  status: "active" | "paused" | "archived" | string;
  llm: { provider: string; model: string; credentialId: string | null };
  browser: { headless: boolean };
  requireApprovalForSensitiveActions: boolean;
}

export interface ProviderModel {
  id: string;
  name: string;
  supportsTools: boolean;
}

export interface Provider {
  id: string;
  name: string;
  description: string;
  requiresApiKey: boolean;
  supportsBaseUrl: boolean;
  defaultBaseUrl: string | null;
  keyPrefix: string | null;
  models: ProviderModel[];
}

export interface Credential {
  id: string;
  provider: string;
  name: string;
  maskedKey: string;
  status: "connected" | "untested" | "invalid";
  lastError: string | null;
  isDefault: boolean;
}

export interface RunOutput {
  format: "text" | "json" | "csv" | "structured";
  content: unknown;
  data?: unknown;
  summary?: string;
}

export interface Awaiting {
  category: string;
  reason: string;
  tool?: string;
  arguments?: Record<string, unknown>;
}

export interface TurnExecution {
  id: string;
  status: RunStatus;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  totalSteps: number;
  errorCode: string | null;
  errorMessage: string | null;
  output: RunOutput | null;
  browserSessionId: string | null;
  awaiting: Awaiting | null;
}

export interface Turn {
  id: string;
  content: string;
  agentId: string | null;
  agentName: string | null;
  taskId: string | null;
  createdAt: string;
  execution: TurnExecution | null;
}

export interface Conversation {
  id: string;
  title: string;
  agentId: string | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  lastStatus: RunStatus | null;
}

/** The chat's browser, kept open between messages so the next one continues on it. */
export interface KeptBrowser {
  sessionId: string;
  /** `idle`: watch-only; `takeover`: someone is controlling it. */
  status: "idle" | "takeover";
  /** Closes at this time unless the chat is used again. */
  idleUntil: string;
  currentUrl: string | null;
  pageTitle: string | null;
  controlledByMe: boolean;
  liveViewAvailable: boolean;
}

export interface ConversationDetail extends Conversation {
  turns: Turn[];
  /** Present while the chat's browser is kept open between messages. */
  browser?: KeptBrowser | null;
}

/** One persisted execution event (also the WebSocket frame shape). */
export interface RunEvent {
  event: string;
  executionId: string;
  seq: number;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface LiveView {
  url: string;
  mode: "view" | "control";
  expiresAt: string;
}

export type ControlAction = "pause" | "resume" | "stop" | "approve" | "reject" | "takeover" | "release";

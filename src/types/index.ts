/**
 * Domain types used by the UI. `src/lib/api` maps the FastAPI backend's
 * responses into these shapes. All timestamps are ISO-8601 strings.
 */

export type ID = string;
export type ISODate = string;

/* ----------------------------------------------------------------------------
 * Users, workspaces, team
 * ------------------------------------------------------------------------- */

export type Role = "owner" | "admin" | "member";

export interface User {
  id: ID;
  name: string;
  email: string;
  avatarUrl?: string;
  role: Role;
  /** False for accounts created through single sign-on that haven't set a password. */
  hasPassword: boolean;
  mfaEnabled: boolean;
  /** Personal switch for notification emails. */
  emailNotifications: boolean;
}

export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

/** An external sign-in (Google, GitHub, OIDC) linked to the user. */
export interface ConnectedAccount {
  id: ID;
  provider: string;
  providerName: string;
  email: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Workspace {
  id: ID;
  name: string;
  slug: string;
  plan: string;
  role: Role;
}

export interface TeamMember extends Omit<User, "hasPassword" | "mfaEnabled" | "emailNotifications"> {
  /** Member id, or invitation id while `status` is "invited". */
  id: ID;
  userId?: ID;
  status: "active" | "invited";
  joinedAt: ISODate;
  lastActiveAt?: ISODate;
}

/* ----------------------------------------------------------------------------
 * LLM providers & credentials
 * ------------------------------------------------------------------------- */

/** Provider ids come from the backend catalog (openai, anthropic, gemini, openrouter, ollama, ...). */
export type LLMProviderId = string;

export interface LLMModel {
  id: string;
  name: string;
  contextWindow?: number;
  supportsTools?: boolean;
}

export interface LLMProvider {
  id: LLMProviderId;
  name: string;
  description: string;
  website?: string;
  models: LLMModel[];
  /** Ollama runs locally and needs a base URL instead of an API key. */
  requiresApiKey: boolean;
  supportsBaseUrl?: boolean;
  defaultBaseUrl?: string;
  keyPrefix?: string;
}

export type CredentialStatus = "connected" | "invalid" | "untested";

/**
 * A stored provider credential. The secret itself is never sent to the
 * client: the API only returns a masked preview (e.g. `sk-…a91F`).
 */
export interface Credential {
  id: ID;
  provider: LLMProviderId;
  name: string;
  maskedKey: string;
  baseUrl?: string;
  status: CredentialStatus;
  isDefault?: boolean;
  defaultModel?: string;
  lastError?: string;
  lastTestedAt?: ISODate;
  agentCount?: number;
  createdAt: ISODate;
  lastUsedAt?: ISODate;
}

export interface CredentialInput {
  provider: LLMProviderId;
  name: string;
  /** Only ever sent on create/rotate, never read back. */
  apiKey?: string;
  baseUrl?: string;
}

export interface Integration {
  provider: LLMProvider;
  status: "connected" | "not_connected" | "error";
  credentialCount: number;
}

/* ----------------------------------------------------------------------------
 * Agents
 * ------------------------------------------------------------------------- */

export type AgentStatus = "active" | "idle" | "paused";

export type AgentToolId =
  | "navigate"
  | "click"
  | "type"
  | "fill_form"
  | "screenshot"
  | "extract"
  | "download"
  | "execute_js"
  | "read_browser_info";

export type AgentIcon =
  | "bot"
  | "search"
  | "shopping-cart"
  | "chart"
  | "file-text"
  | "globe"
  | "mail"
  | "shield"
  | "database"
  | "zap";

export type AgentColor = "violet" | "blue" | "emerald" | "amber" | "rose" | "cyan";

export interface LLMConfig {
  provider: LLMProviderId;
  model: string;
  credentialId: ID | null;
  temperature: number;
  maxSteps: number;
}

export interface BrowserConfig {
  headless: boolean;
  browser: "chromium";
  /** Navigation timeout per page load. */
  timeoutSeconds: number;
  /** Maximum browser actions per run. */
  maxNavigationSteps: number;
  persistSession: boolean;
  captureScreenshots: boolean;
  viewport: { width: number; height: number };
}

export interface Agent {
  id: ID;
  name: string;
  description: string;
  icon: AgentIcon;
  color: AgentColor;
  systemInstructions: string;
  status: AgentStatus;
  llm: LLMConfig;
  browser: BrowserConfig;
  tools: AgentToolId[];
  requireApproval: boolean;
  tasksCompleted: number;
  tasksFailed: number;
  avgDurationSeconds: number;
  lastExecutionAt?: ISODate;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type AgentInput = Pick<
  Agent,
  "name" | "description" | "icon" | "color" | "systemInstructions" | "llm" | "browser" | "tools"
> & { requireApproval?: boolean };

/* ----------------------------------------------------------------------------
 * Tasks
 * ------------------------------------------------------------------------- */

export type TaskStatus =
  | "draft"
  | "queued"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type OutputFormat = "text" | "json" | "csv";

export interface TaskVariable {
  key: string;
  value: string;
}

export interface Task {
  id: ID;
  name: string;
  instructions: string;
  targetUrl: string;
  agentId: ID;
  variables: TaskVariable[];
  priority: TaskPriority;
  maxRetries: number;
  timeoutSeconds: number;
  outputFormat: OutputFormat;
  scheduledAt?: ISODate;
  status: TaskStatus;
  /** 0-100, meaningful while running (the run's steps against the agent's step limit). */
  progress: number;
  createdAt: ISODate;
  startedAt?: ISODate;
  finishedAt?: ISODate;
  durationSeconds?: number;
  lastExecutionId?: ID;
  error?: string;
}

export type TaskInput = Pick<
  Task,
  | "name"
  | "instructions"
  | "targetUrl"
  | "agentId"
  | "variables"
  | "priority"
  | "maxRetries"
  | "timeoutSeconds"
  | "outputFormat"
  | "scheduledAt"
>;

/* ----------------------------------------------------------------------------
 * Workflows
 * ------------------------------------------------------------------------- */

export type WorkflowStatus = "idle" | "running" | "succeeded" | "failed" | "draft";

export interface WorkflowStep {
  id: ID;
  agentId: ID;
  label: string;
}

export interface Workflow {
  id: ID;
  name: string;
  description: string;
  steps: WorkflowStep[];
  status: WorkflowStatus;
  lastRunAt?: ISODate;
  runCount: number;
  createdAt: ISODate;
}

export type WorkflowInput = Pick<Workflow, "name" | "description" | "steps">;

/* ----------------------------------------------------------------------------
 * Browser sessions & executions
 * ------------------------------------------------------------------------- */

/** `idle`: a chat's browser kept open between messages. */
export type SessionStatus = "connecting" | "live" | "paused" | "takeover" | "idle" | "ended" | "error";

export type ToolCallStatus = "pending" | "success" | "error";

export interface ToolCall {
  id: ID;
  tool: string;
  args: Record<string, unknown>;
  status: ToolCallStatus;
  durationMs: number;
  timestamp: ISODate;
  result?: string;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  id: ID;
  level: LogLevel;
  message: string;
  timestamp: ISODate;
  source: string;
}

export type StepKind = "thought" | "action" | "observation" | "error";

/** One reasoning/action step of an agent, rendered in timelines. */
export interface ExecutionStep {
  id: ID;
  kind: StepKind;
  title: string;
  detail?: string;
  url?: string;
  toolCall?: ToolCall;
  screenshotId?: ID;
  timestamp: ISODate;
}

/** A screenshot artifact. The image is fetched with a short-lived signed URL. */
export interface Screenshot {
  id: ID;
  url: string;
  title: string;
  timestamp: ISODate;
  step?: number;
}

/** A real browser container run for one execution. */
export interface BrowserSession {
  id: ID;
  executionId: ID;
  taskId?: ID;
  taskName?: string;
  agentId?: ID;
  status: SessionStatus;
  currentUrl: string;
  pageTitle: string;
  browser: BrowserConfig["browser"];
  headless: boolean;
  viewport: { width: number; height: number };
  startedAt: ISODate;
  endedAt?: ISODate;
  /** The noVNC live view can be opened (headed and still running). */
  liveViewAvailable: boolean;
  error?: string;
}

/** Backend run status, folded into the four states the history UI shows. */
export type ExecutionStatus = "running" | "succeeded" | "failed" | "cancelled";

export type RunState = "queued" | "running" | "paused" | "waiting_for_approval" | "completed" | "failed" | "cancelled";

export interface TokenUsage {
  input: number;
  output: number;
}

export interface Execution {
  id: ID;
  taskId: ID;
  taskName: string;
  agentId: ID;
  sessionId?: ID;
  status: ExecutionStatus;
  /** The exact backend status (queued, paused, waiting_for_approval, ...). */
  state: RunState;
  trigger?: string;
  startedAt: ISODate;
  finishedAt?: ISODate;
  durationSeconds: number;
  /** null when the provider reported no usage (never estimated). */
  tokens: TokenUsage | null;
  costUsd: number | null;
  model: string;
  provider: LLMProviderId;
  error?: string;
  errorCode?: string;
  totalSteps: number;
  /** Filled in by `executions.get()`; empty in lists. */
  steps: ExecutionStep[];
  logs: LogEntry[];
  screenshots: Screenshot[];
  output?: { format: OutputFormat | "structured"; content: string; summary?: string };
}

/* ----------------------------------------------------------------------------
 * Activity, notifications, analytics
 * ------------------------------------------------------------------------- */

export type ActivityKind =
  | "task_queued"
  | "task_started"
  | "task_completed"
  | "task_failed"
  | "task_cancelled"
  | "task_paused"
  | "task_resumed"
  | "approval_requested";

export interface ActivityEvent {
  id: ID;
  kind: ActivityKind;
  message: string;
  agentId?: ID;
  agentName?: string;
  taskId?: ID;
  executionId?: ID;
  timestamp: ISODate;
}

export interface Notification {
  id: ID;
  title: string;
  body: string;
  kind: "info" | "success" | "warning" | "error";
  read: boolean;
  href?: string;
  timestamp: ISODate;
}

export interface DailyExecutionPoint {
  date: ISODate;
  succeeded: number;
  failed: number;
  tokens: number;
  avgDurationSeconds: number;
}

export interface ProviderUsage {
  provider: LLMProviderId;
  model: string;
  executions: number;
  tokens: number;
  costUsd: number;
}

export interface AgentPerformance {
  agentId: ID;
  name: string;
  executions: number;
  successRate: number;
  avgDurationSeconds: number;
  tokens: number;
}

export interface AnalyticsSummary {
  totalExecutions: number;
  succeeded: number;
  failed: number;
  avgDurationSeconds: number;
  totalTokens: number;
  totalCostUsd: number;
  daily: DailyExecutionPoint[];
  providers: ProviderUsage[];
  agents: AgentPerformance[];
}

export interface OverviewStats {
  totalAgents: number;
  activeAgents: number;
  totalTasks: number;
  tasksCompleted: number;
  tasksFailed: number;
  runningExecutions: number;
  totalSessions: number;
  liveSessions: number;
}

export type AnalyticsRange = "7d" | "14d" | "30d" | "90d";

/** Workspace settings as stored by the backend (plus the workspace's own name/slug). */
export interface WorkspaceSettings {
  workspaceName: string;
  workspaceSlug: string;
  timezone: string;
  defaultProvider: LLMProviderId | null;
  defaultModel: string | null;
  notifications: {
    taskFailures: boolean;
    approvalRequests: boolean;
    weeklyDigest: boolean;
  };
  security: {
    requireApprovalForSensitiveActions: boolean;
    allowJsExecution: boolean;
    /** Empty = any public site. */
    allowedDomains: string[];
  };
  limits: {
    maxConcurrentExecutions: number;
    maxExecutionTimeoutSeconds: number;
    /** null = no budget set. */
    monthlyTokenBudget: number | null;
  };
}

export interface WorkspaceSettingsPatch {
  workspaceName?: string;
  workspaceSlug?: string;
  timezone?: string;
  defaultProvider?: LLMProviderId | null;
  defaultModel?: string | null;
  notifications?: Partial<WorkspaceSettings["notifications"]>;
  security?: Partial<WorkspaceSettings["security"]>;
  limits?: Partial<WorkspaceSettings["limits"]>;
}

/* ----------------------------------------------------------------------------
 * Query helpers
 * ------------------------------------------------------------------------- */

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TaskQuery {
  search?: string;
  status?: TaskStatus | "all";
  agentId?: ID | "all";
  dateRange?: "24h" | "7d" | "30d" | "all";
  sortBy?: "createdAt" | "name" | "priority" | "status";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}

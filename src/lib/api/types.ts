/**
 * The contract between the UI and the data layer. `src/lib/api/backend.ts`
 * implements it against the FastAPI backend, mapping its responses into the
 * UI's domain types (`@/types`).
 */
import type {
  MfaStatus,
  ConnectedAccount,
  ActivityEvent,
  Agent,
  AgentInput,
  AgentStatus,
  AnalyticsRange,
  AnalyticsSummary,
  BrowserSession,
  Credential,
  CredentialInput,
  Execution,
  ID,
  Integration,
  Notification,
  OverviewStats,
  Paginated,
  Role,
  Task,
  TaskInput,
  TaskQuery,
  TeamMember,
  User,
  Workflow,
  WorkflowInput,
  Workspace,
  WorkspaceSettings,
  WorkspaceSettingsPatch,
} from "@/types";

export type SessionAction = "pause" | "resume" | "stop" | "takeover" | "release";

export interface AgentsApi {
  list(): Promise<Agent[]>;
  get(id: ID): Promise<Agent>;
  create(input: AgentInput): Promise<Agent>;
  update(id: ID, input: Partial<AgentInput>): Promise<Agent>;
  duplicate(id: ID): Promise<Agent>;
  setStatus(id: ID, status: AgentStatus): Promise<Agent>;
  /** Archives the agent (its run history is kept). */
  remove(id: ID): Promise<void>;
}

export interface TasksApi {
  list(query?: TaskQuery): Promise<Paginated<Task>>;
  get(id: ID): Promise<Task>;
  /** Creates the task and queues a run unless it's scheduled. */
  create(input: TaskInput): Promise<Task>;
  run(id: ID): Promise<Task>;
  cancel(id: ID): Promise<Task>;
  retry(id: ID): Promise<Task>;
  approve(id: ID): Promise<Task>;
  reject(id: ID): Promise<Task>;
  remove(id: ID): Promise<void>;
}

export interface WorkflowsApi {
  list(): Promise<Workflow[]>;
  create(input: WorkflowInput): Promise<Workflow>;
  duplicate(id: ID): Promise<Workflow>;
  run(id: ID): Promise<Workflow>;
  remove(id: ID): Promise<void>;
}

export interface SessionsApi {
  list(): Promise<BrowserSession[]>;
  get(id: ID): Promise<BrowserSession>;
  /** Sends a control request to the session's run; the worker applies it at its next safe point. */
  control(id: ID, action: SessionAction): Promise<void>;
}

export interface ExecutionQuery {
  agentId?: ID;
  status?: Execution["status"] | "all";
  search?: string;
}

export interface ExecutionsApi {
  list(query?: ExecutionQuery): Promise<Execution[]>;
  get(id: ID): Promise<Execution>;
}

export interface CredentialsApi {
  list(): Promise<Credential[]>;
  create(input: CredentialInput): Promise<Credential>;
  update(id: ID, input: Partial<CredentialInput>): Promise<Credential>;
  remove(id: ID): Promise<void>;
  test(id: ID): Promise<Credential>;
}

export interface IntegrationsApi {
  list(): Promise<Integration[]>;
}

export interface AnalyticsApi {
  overview(): Promise<OverviewStats>;
  summary(range: AnalyticsRange): Promise<AnalyticsSummary>;
}

export interface ActivityApi {
  list(limit?: number): Promise<ActivityEvent[]>;
}

/** Derived from real runs that need attention (failed / waiting for approval). Read state is kept per browser. */
export interface NotificationsApi {
  list(): Promise<Notification[]>;
  markRead(id: ID): Promise<void>;
  markAllRead(): Promise<void>;
}

export interface TeamApi {
  list(): Promise<TeamMember[]>;
  invite(email: string, role: Role): Promise<{ status: "added" | "invited" }>;
  updateRole(id: ID, role: Role): Promise<TeamMember>;
  /** Removes a member, or revokes a pending invitation. */
  remove(member: Pick<TeamMember, "id" | "status">): Promise<void>;
}

export interface SettingsApi {
  get(): Promise<WorkspaceSettings>;
  update(patch: WorkspaceSettingsPatch): Promise<WorkspaceSettings>;
}

export interface AccountApi {
  me(): Promise<User>;
  workspaces(): Promise<Workspace[]>;
  updateProfile(input: { name?: string; emailNotifications?: boolean }): Promise<User>;
  /** `currentPassword` is omitted when an SSO-only account sets its first password. */
  changePassword(input: { currentPassword?: string; newPassword: string }): Promise<void>;
  mfaStatus(): Promise<MfaStatus>;
  /** New authenticator secret; nothing changes until `mfaEnable` confirms a code. */
  mfaSetup(): Promise<{ secret: string; otpauthUri: string }>;
  /** Returns the recovery codes (shown once). */
  mfaEnable(code: string): Promise<string[]>;
  mfaDisable(input: { password?: string; code: string }): Promise<void>;
  mfaRegenerateRecoveryCodes(code: string): Promise<string[]>;
  identities(): Promise<ConnectedAccount[]>;
  unlinkIdentity(id: ID): Promise<void>;
  /** Owner only. Refused while runs are active, or for the user's only workspace. */
  deleteWorkspace(id: ID): Promise<void>;
}

export interface Api {
  agents: AgentsApi;
  tasks: TasksApi;
  workflows: WorkflowsApi;
  sessions: SessionsApi;
  executions: ExecutionsApi;
  credentials: CredentialsApi;
  integrations: IntegrationsApi;
  analytics: AnalyticsApi;
  activity: ActivityApi;
  notifications: NotificationsApi;
  team: TeamApi;
  settings: SettingsApi;
  account: AccountApi;
}

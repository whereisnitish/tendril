/**
 * The UI's data API, implemented against the FastAPI backend. Each function
 * calls the real endpoint and maps the response into the UI's types. Nothing
 * here invents data: when the backend has no value, the field is empty/null.
 */
import { backend, call, currentWorkspaceId, getAll } from "@/lib/backend/session";
import { registerCatalog, toolLabel } from "@/lib/catalog";
import type {
  MfaStatus,
  ConnectedAccount,
  ActivityEvent,
  ActivityKind,
  Agent,
  AgentInput,
  AgentToolId,
  AnalyticsSummary,
  BrowserSession,
  Credential,
  Execution,
  ExecutionStep,
  Integration,
  LogEntry,
  Notification,
  OverviewStats,
  RunState,
  Screenshot,
  SessionStatus,
  Task,
  TaskStatus,
  TeamMember,
  User,
  Workflow,
  WorkflowStatus,
  Workspace,
  WorkspaceSettings,
} from "@/types";
import type { Api } from "./types";

/* ------------------------------------------------------------------ helpers */

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const opt = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : 0);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));

/* ------------------------------------------------------------------- agents */

const ALL_TOOLS: AgentToolId[] = ["navigate", "click", "type", "fill_form", "screenshot", "extract", "download", "execute_js", "read_browser_info"];

interface BAgent {
  id: string;
  name: string;
  description: string;
  icon: Agent["icon"];
  color: Agent["color"];
  systemPrompt: string;
  instructions: string;
  status: string;
  llm: { provider: string; model: string; credentialId: string | null; temperature: number; maxSteps: number; maxTokens: number | null; maxTokenBudget: number | null };
  browser: {
    headless: boolean;
    navigationTimeoutMs: number;
    actionTimeoutMs: number;
    persistSession: boolean;
    captureScreenshots: boolean;
    viewport: { width: number; height: number };
    maxBrowserActions: number;
  };
  toolPermissions: Record<string, boolean>;
  requireApprovalForSensitiveActions: boolean;
  stats: { executionsTotal: number; executionsCompleted: number; executionsFailed: number; running: number; avgDurationSeconds: number | null };
  lastExecutionAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function toAgent(a: BAgent): Agent {
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    icon: a.icon,
    color: a.color,
    systemInstructions: a.systemPrompt,
    // "active" in the backend means enabled; show "active" only while it's actually running something.
    status: a.status === "paused" ? "paused" : a.stats.running > 0 ? "active" : "idle",
    llm: { provider: a.llm.provider, model: a.llm.model, credentialId: a.llm.credentialId, temperature: a.llm.temperature, maxSteps: a.llm.maxSteps },
    browser: {
      headless: a.browser.headless,
      browser: "chromium",
      timeoutSeconds: Math.round(a.browser.navigationTimeoutMs / 1000),
      maxNavigationSteps: a.browser.maxBrowserActions,
      persistSession: a.browser.persistSession,
      captureScreenshots: a.browser.captureScreenshots,
      viewport: a.browser.viewport,
    },
    tools: ALL_TOOLS.filter((t) => a.toolPermissions[t]),
    requireApproval: a.requireApprovalForSensitiveActions,
    tasksCompleted: a.stats.executionsCompleted,
    tasksFailed: a.stats.executionsFailed,
    avgDurationSeconds: a.stats.avgDurationSeconds ?? 0,
    lastExecutionAt: a.lastExecutionAt ?? undefined,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

function agentBody(input: Partial<AgentInput>): Json {
  const body: Json = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.description !== undefined) body.description = input.description;
  if (input.icon !== undefined) body.icon = input.icon;
  if (input.color !== undefined) body.color = input.color;
  if (input.systemInstructions !== undefined) body.systemPrompt = input.systemInstructions;
  if (input.llm) {
    body.llm = {
      provider: input.llm.provider,
      model: input.llm.model,
      credentialId: input.llm.credentialId,
      temperature: input.llm.temperature,
      maxSteps: input.llm.maxSteps,
    };
  }
  if (input.browser) {
    body.browser = {
      browser: "chromium",
      headless: input.browser.headless,
      navigationTimeoutMs: Math.max(1, input.browser.timeoutSeconds) * 1000,
      persistSession: input.browser.persistSession,
      captureScreenshots: input.browser.captureScreenshots,
      viewport: input.browser.viewport,
      maxBrowserActions: input.browser.maxNavigationSteps,
    };
  }
  if (input.tools) body.toolPermissions = Object.fromEntries(ALL_TOOLS.map((t) => [t, input.tools!.includes(t)]));
  if (input.requireApproval !== undefined) body.requireApprovalForSensitiveActions = input.requireApproval;
  return body;
}

/* -------------------------------------------------------------------- tasks */

interface BExecution {
  id: string;
  taskId: string;
  agentId: string;
  status: RunState;
  trigger: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  totalSteps: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: string | number | null;
  provider: string | null;
  model: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  taskName: string | null;
  currentUrl: string | null;
  progress: { step?: number; maxSteps?: number } | null;
}

interface BTask {
  id: string;
  name: string;
  instructions: string;
  targetUrl: string | null;
  agentId: string;
  inputs: { key: string; value: string }[];
  priority: Task["priority"];
  maxRetries: number;
  timeoutSeconds: number;
  outputFormat: string;
  scheduledAt: string | null;
  status: string;
  lastExecutionId: string | null;
  lastExecution: BExecution | null;
  createdAt: string;
}

const TASK_STATUS: Record<string, TaskStatus> = {
  draft: "draft",
  queued: "queued",
  running: "running",
  waiting_for_approval: "waiting_approval",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
};

function toTask(t: BTask): Task {
  const e = t.lastExecution;
  const progress = e?.progress?.maxSteps ? Math.min(100, Math.round(((e.progress.step ?? 0) / e.progress.maxSteps) * 100)) : 0;
  return {
    id: t.id,
    name: t.name,
    instructions: t.instructions,
    targetUrl: t.targetUrl ?? "",
    agentId: t.agentId,
    variables: t.inputs.map((i) => ({ key: i.key, value: i.value })),
    priority: t.priority,
    maxRetries: t.maxRetries,
    timeoutSeconds: t.timeoutSeconds,
    outputFormat: t.outputFormat === "csv" ? "csv" : t.outputFormat === "json" || t.outputFormat === "structured" ? "json" : "text",
    scheduledAt: t.scheduledAt ?? undefined,
    status: TASK_STATUS[t.status] ?? "draft",
    progress: t.status === "completed" ? 100 : progress,
    createdAt: t.createdAt,
    startedAt: e?.startedAt ?? undefined,
    finishedAt: e?.completedAt ?? undefined,
    durationSeconds: e?.durationMs != null ? e.durationMs / 1000 : undefined,
    lastExecutionId: t.lastExecutionId ?? undefined,
    error: e?.errorMessage ?? undefined,
  };
}

const DATE_RANGE_MS = { "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 } as const;
const TASK_SORT: Record<string, string> = { createdAt: "created_at", name: "name", priority: "priority", status: "status" };

/* --------------------------------------------------------------- executions */

const EXEC_STATUS: Record<RunState, Execution["status"]> = {
  queued: "running",
  running: "running",
  paused: "running",
  waiting_for_approval: "running",
  completed: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
};

function toExecution(e: BExecution): Execution {
  const hasTokens = e.inputTokens != null || e.outputTokens != null;
  return {
    id: e.id,
    taskId: e.taskId,
    taskName: e.taskName ?? "Untitled task",
    agentId: e.agentId,
    status: EXEC_STATUS[e.status] ?? "running",
    state: e.status,
    trigger: e.trigger,
    startedAt: e.startedAt ?? e.createdAt,
    finishedAt: e.completedAt ?? undefined,
    durationSeconds: e.durationMs != null ? e.durationMs / 1000 : 0,
    tokens: hasTokens ? { input: e.inputTokens ?? 0, output: e.outputTokens ?? 0 } : null,
    costUsd: numOrNull(e.costUsd),
    model: e.model ?? "",
    provider: e.provider ?? "",
    error: e.errorMessage ?? undefined,
    errorCode: e.errorCode ?? undefined,
    totalSteps: e.totalSteps,
    steps: [],
    logs: [],
    screenshots: [],
  };
}

interface BEvent {
  event: string;
  seq: number;
  timestamp: string;
  data: Json;
}

/** Builds the step timeline from the persisted event stream. */
function stepsFromEvents(events: BEvent[]): ExecutionStep[] {
  const steps: ExecutionStep[] = [];
  const actions = new Map<number, ExecutionStep>();
  for (const ev of events) {
    const d = ev.data ?? {};
    const id = `ev_${ev.seq}`;
    switch (ev.event) {
      case "agent.thinking":
        if (str(d.thought).trim()) steps.push({ id, kind: "thought", title: "Reasoning", detail: str(d.thought).trim(), timestamp: ev.timestamp });
        break;
      case "tool.called": {
        const tool = str(d.tool);
        const step: ExecutionStep = {
          id,
          kind: "action",
          title: toolLabel(tool),
          url: opt((d.arguments as Json | undefined)?.url),
          toolCall: { id, tool, args: (d.arguments as Json) ?? {}, status: "pending", durationMs: 0, timestamp: ev.timestamp },
          timestamp: ev.timestamp,
        };
        if (typeof d.step === "number") actions.set(d.step, step);
        steps.push(step);
        break;
      }
      case "agent.action_completed": {
        const step = typeof d.step === "number" ? actions.get(d.step) : undefined;
        if (step?.toolCall) {
          step.toolCall.status = d.ok === false ? "error" : "success";
          step.toolCall.durationMs = num(d.durationMs);
        }
        break;
      }
      case "tool.result": {
        const step = typeof d.step === "number" ? actions.get(d.step) : undefined;
        const preview = opt(d.preview) ?? opt(d.summary) ?? opt(d.error);
        if (step?.toolCall && preview) step.toolCall.result = preview;
        break;
      }
      case "browser.url_changed":
        steps.push({ id, kind: "observation", title: opt(d.title) ?? "Page changed", url: opt(d.url), timestamp: ev.timestamp });
        break;
      case "screenshot.created": {
        const step = typeof d.step === "number" ? actions.get(d.step) : undefined;
        if (step && !step.screenshotId) step.screenshotId = str(d.artifactId);
        else steps.push({ id, kind: "observation", title: d.final ? "Final page" : "Screenshot", url: opt(d.url), screenshotId: str(d.artifactId), timestamp: ev.timestamp });
        break;
      }
      case "agent.error":
        steps.push({ id, kind: "error", title: str(d.code).replace(/_/g, " ") || "Error", detail: opt(d.message) ?? opt(d.url), timestamp: ev.timestamp });
        break;
      case "execution.waiting_for_approval":
        steps.push({ id, kind: "observation", title: "Waiting for a person", detail: str(d.reason), timestamp: ev.timestamp });
        break;
      case "execution.failed":
        steps.push({ id, kind: "error", title: "Run failed", detail: str(d.message), timestamp: ev.timestamp });
        break;
    }
  }
  return steps;
}

const LOG_LEVEL: Record<string, LogEntry["level"]> = { debug: "debug", info: "info", warning: "warn", error: "error" };

/* ----------------------------------------------------------------- sessions */

interface BSession {
  id: string;
  executionId: string;
  agentId: string | null;
  status: string;
  browser: string;
  headless: boolean;
  viewport: { width?: number; height?: number };
  currentUrl: string | null;
  pageTitle: string | null;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  createdAt: string;
  liveViewAvailable: boolean;
}

const SESSION_STATUS: Record<string, SessionStatus> = { starting: "connecting", ready: "live", paused: "paused", takeover: "takeover", idle: "idle", closed: "ended", error: "error" };

function toSession(s: BSession, exec?: BExecution): BrowserSession {
  return {
    id: s.id,
    executionId: s.executionId,
    taskId: exec?.taskId,
    taskName: exec?.taskName ?? undefined,
    agentId: s.agentId ?? exec?.agentId,
    status: SESSION_STATUS[s.status] ?? "ended",
    currentUrl: s.currentUrl ?? "",
    pageTitle: s.pageTitle ?? "",
    browser: "chromium",
    headless: s.headless,
    viewport: { width: s.viewport.width ?? 1280, height: s.viewport.height ?? 800 },
    startedAt: s.startedAt ?? s.createdAt,
    endedAt: s.endedAt ?? undefined,
    liveViewAvailable: s.liveViewAvailable,
    error: s.error ?? undefined,
  };
}

/* ---------------------------------------------------------------- workflows */

interface BWorkflow {
  id: string;
  name: string;
  description: string;
  status: string;
  nodes: { id: string; key: string; name: string; agentId: string; instructions: string; position: number }[];
  edges: { source: string; target: string }[];
  runCount: number;
  lastRun: { status: string; startedAt: string | null; createdAt: string } | null;
  createdAt: string;
}

function toWorkflow(w: BWorkflow): Workflow {
  // Order nodes along the edges (entry first), falling back to their saved position.
  const byKey = new Map(w.nodes.map((n) => [n.key, n]));
  const next = new Map(w.edges.map((e) => [e.source, e.target]));
  const targets = new Set(w.edges.map((e) => e.target));
  const ordered: BWorkflow["nodes"] = [];
  let cur = w.nodes.find((n) => !targets.has(n.key))?.key;
  while (cur && byKey.has(cur) && !ordered.some((n) => n.key === cur)) {
    ordered.push(byKey.get(cur)!);
    cur = next.get(cur);
  }
  for (const n of [...w.nodes].sort((a, b) => a.position - b.position)) if (!ordered.includes(n)) ordered.push(n);

  const run = w.lastRun?.status;
  const status: WorkflowStatus =
    run === "queued" || run === "running" ? "running" : run === "completed" ? "succeeded" : run === "failed" || run === "cancelled" ? "failed" : w.status === "draft" ? "draft" : "idle";
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    steps: ordered.map((n) => ({ id: n.id, agentId: n.agentId, label: n.instructions || n.name })),
    status,
    lastRunAt: w.lastRun?.startedAt ?? w.lastRun?.createdAt ?? undefined,
    runCount: w.runCount,
    createdAt: w.createdAt,
  };
}

/* --------------------------------------------------------------- activity */

const ACTIVITY: Record<string, { kind: ActivityKind; verb: string }> = {
  "execution.queued": { kind: "task_queued", verb: "queued" },
  "execution.started": { kind: "task_started", verb: "started" },
  "execution.completed": { kind: "task_completed", verb: "completed" },
  "execution.failed": { kind: "task_failed", verb: "failed" },
  "execution.cancelled": { kind: "task_cancelled", verb: "was stopped" },
  "execution.paused": { kind: "task_paused", verb: "paused" },
  "execution.resumed": { kind: "task_resumed", verb: "resumed" },
  "execution.waiting_for_approval": { kind: "approval_requested", verb: "is waiting for approval" },
};

interface BActivity {
  event: string;
  executionId: string;
  taskId: string;
  taskName: string;
  agentId: string;
  agentName: string;
  timestamp: string;
  data: Json;
}

function toActivity(a: BActivity, i: number): ActivityEvent | null {
  const m = ACTIVITY[a.event];
  if (!m) return null;
  return {
    id: `${a.executionId}:${a.event}:${i}`,
    kind: m.kind,
    message: `${a.agentName}: “${a.taskName}” ${m.verb}`,
    agentId: a.agentId,
    agentName: a.agentName,
    taskId: a.taskId,
    executionId: a.executionId,
    timestamp: a.timestamp,
  };
}

/* ------------------------------------------------------------ notifications */

const READ_KEY = "tendril:notifications:read";

function readIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(`${READ_KEY}:${currentWorkspaceId()}`) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function saveReadIds(ids: Set<string>) {
  try {
    localStorage.setItem(`${READ_KEY}:${currentWorkspaceId()}`, JSON.stringify([...ids].slice(-500)));
  } catch {
    // storage unavailable: read state just isn't remembered
  }
}

async function attentionItems(): Promise<Notification[]> {
  const prefs = (await backend.get<BSettings>("/settings")).notifications;
  const none = Promise.resolve({ items: [] as BExecution[] });
  const [waiting, failed] = await Promise.all([
    prefs.approvalRequests ? backend.get<{ items: BExecution[] }>("/executions", { status: "waiting_for_approval", pageSize: 20 }) : none,
    prefs.taskFailures
      ? backend.get<{ items: BExecution[] }>("/executions", { status: "failed", pageSize: 20, createdFrom: new Date(Date.now() - 7 * 86_400_000).toISOString() })
      : none,
  ]);
  const read = readIds();
  const items: Notification[] = [
    ...waiting.items.map((e) => ({
      id: `approval:${e.id}`,
      title: "Approval required",
      body: `“${e.taskName ?? "A task"}” is waiting for you.`,
      kind: "warning" as const,
      href: `/dashboard/history/${e.id}`,
      timestamp: e.startedAt ?? e.createdAt,
    })),
    ...failed.items.map((e) => ({
      id: `failed:${e.id}`,
      title: "Task failed",
      body: `“${e.taskName ?? "A task"}”: ${e.errorMessage ?? e.errorCode ?? "failed"}`,
      kind: "error" as const,
      href: `/dashboard/history/${e.id}`,
      timestamp: e.completedAt ?? e.createdAt,
    })),
  ].map((n) => ({ ...n, read: read.has(n.id) }));
  return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

/* -------------------------------------------------------------- team/users */

interface BMember {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  role: TeamMember["role"];
  joinedAt: string;
  lastActiveAt: string | null;
}

const toMember = (m: BMember): TeamMember => ({
  id: m.id,
  userId: m.userId,
  name: m.fullName,
  email: m.email,
  role: m.role,
  status: "active",
  joinedAt: m.joinedAt,
  lastActiveAt: m.lastActiveAt ?? undefined,
});

interface BUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  hasPassword: boolean;
  mfaEnabled: boolean;
  emailNotifications: boolean;
}

const toUser = (u: BUser, ws: Workspace): User => ({
  id: u.id,
  name: u.fullName,
  email: u.email,
  avatarUrl: u.avatarUrl ?? undefined,
  role: ws.role,
  hasPassword: u.hasPassword,
  mfaEnabled: u.mfaEnabled,
  emailNotifications: u.emailNotifications,
});

async function currentWorkspace(): Promise<Workspace> {
  const list = await backend.get<Workspace[]>("/workspaces");
  const ws = list.find((w) => w.id === currentWorkspaceId()) ?? list[0];
  if (!ws) throw new Error("No workspace");
  return ws;
}

/* -------------------------------------------------------------- settings */

interface BSettings {
  timezone: string;
  defaultProvider: string | null;
  defaultModel: string | null;
  notifications: WorkspaceSettings["notifications"];
  limits: WorkspaceSettings["limits"];
  security: WorkspaceSettings["security"];
}

function toSettings(s: BSettings, ws: Workspace): WorkspaceSettings {
  return {
    workspaceName: ws.name,
    workspaceSlug: ws.slug,
    timezone: s.timezone,
    defaultProvider: s.defaultProvider,
    defaultModel: s.defaultModel,
    notifications: s.notifications,
    security: s.security,
    limits: s.limits,
  };
}

/* -------------------------------------------------------------- credentials */

interface BCredential {
  id: string;
  provider: string;
  name: string;
  maskedKey: string;
  baseUrl: string | null;
  defaultModel: string | null;
  isDefault: boolean;
  status: Credential["status"];
  lastTestedAt: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  agentCount: number;
}

const toCredential = (c: BCredential): Credential => ({
  id: c.id,
  provider: c.provider,
  name: c.name,
  maskedKey: c.maskedKey,
  baseUrl: c.baseUrl ?? undefined,
  status: c.status,
  isDefault: c.isDefault,
  defaultModel: c.defaultModel ?? undefined,
  lastError: c.lastError ?? undefined,
  lastTestedAt: c.lastTestedAt ?? undefined,
  agentCount: c.agentCount,
  createdAt: c.createdAt,
  lastUsedAt: c.lastUsedAt ?? undefined,
});

interface BProvider {
  id: string;
  name: string;
  description: string;
  requiresApiKey: boolean;
  supportsBaseUrl: boolean;
  defaultBaseUrl: string | null;
  keyPrefix: string | null;
  models: { id: string; name: string; contextWindow: number | null; supportsTools: boolean }[];
}

const PROVIDER_SITES: Record<string, string> = {
  openai: "https://platform.openai.com",
  anthropic: "https://console.anthropic.com",
  gemini: "https://aistudio.google.com",
  openrouter: "https://openrouter.ai",
  ollama: "https://ollama.com",
};

/* -------------------------------------------------------------------- API */

export const backendApi: Api = {
  agents: {
    list: async () => (await getAll<BAgent>("/agents", { sort: "name" })).map(toAgent),
    get: async (id) => toAgent(await backend.get<BAgent>(`/agents/${id}`)),
    create: async (input) => toAgent(await backend.post<BAgent>("/agents", agentBody(input))),
    update: async (id, input) => toAgent(await backend.patch<BAgent>(`/agents/${id}`, agentBody(input))),
    duplicate: async (id) => toAgent(await backend.post<BAgent>(`/agents/${id}/duplicate`)),
    setStatus: async (id, status) => toAgent(await backend.post<BAgent>(`/agents/${id}/${status === "paused" ? "pause" : "resume"}`)),
    remove: (id) => backend.delete(`/agents/${id}`),
  },

  tasks: {
    list: async (q = {}) => {
      const res = await backend.get<{ items: BTask[]; total: number; page: number; pageSize: number }>("/tasks", {
        search: q.search,
        status: q.status && q.status !== "all" ? (q.status === "waiting_approval" ? "waiting_for_approval" : q.status) : undefined,
        agentId: q.agentId && q.agentId !== "all" ? q.agentId : undefined,
        createdFrom: q.dateRange && q.dateRange !== "all" ? new Date(Date.now() - DATE_RANGE_MS[q.dateRange]).toISOString() : undefined,
        sort: `${q.sortDir === "asc" ? "" : "-"}${TASK_SORT[q.sortBy ?? "createdAt"]}`,
        page: q.page,
        pageSize: q.pageSize,
      });
      return { items: res.items.map(toTask), total: res.total, page: res.page, pageSize: res.pageSize };
    },
    get: async (id) => toTask(await backend.get<BTask>(`/tasks/${id}`)),
    create: async (input) =>
      toTask(
        await call<BTask>("/tasks", {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: {
            name: input.name,
            instructions: input.instructions,
            targetUrl: input.targetUrl || null,
            agentId: input.agentId,
            inputs: input.variables.filter((v) => v.key.trim()).map((v) => ({ key: v.key.trim(), value: v.value })),
            priority: input.priority,
            maxRetries: input.maxRetries,
            timeoutSeconds: input.timeoutSeconds,
            outputFormat: input.outputFormat,
            // datetime-local values have no zone: interpret in the browser's zone, send UTC.
            scheduledAt: input.scheduledAt ? new Date(input.scheduledAt).toISOString() : null,
            runImmediately: !input.scheduledAt,
          },
        }),
      ),
    run: async (id) => {
      await call(`/tasks/${id}/execute`, { method: "POST", body: {}, idempotencyKey: crypto.randomUUID() });
      return toTask(await backend.get<BTask>(`/tasks/${id}`));
    },
    cancel: async (id) => toTask(await backend.post<BTask>(`/tasks/${id}/cancel`)),
    retry: async (id) => {
      await call(`/tasks/${id}/retry`, { method: "POST", body: {}, idempotencyKey: crypto.randomUUID() });
      return toTask(await backend.get<BTask>(`/tasks/${id}`));
    },
    approve: async (id) => {
      const task = await backend.get<BTask>(`/tasks/${id}`);
      if (task.lastExecutionId) await backend.post(`/executions/${task.lastExecutionId}/control`, { action: "approve" });
      return toTask(task);
    },
    reject: async (id) => {
      const task = await backend.get<BTask>(`/tasks/${id}`);
      if (task.lastExecutionId) await backend.post(`/executions/${task.lastExecutionId}/control`, { action: "reject" });
      return toTask(task);
    },
    remove: (id) => backend.delete(`/tasks/${id}`),
  },

  workflows: {
    list: async () => (await getAll<BWorkflow>("/workflows")).map(toWorkflow),
    create: async (input) => {
      const keys = input.steps.map((_, i) => `step_${i + 1}`);
      const nodes = input.steps.map((s, i) => ({
        key: keys[i],
        name: `Step ${i + 1}`,
        agentId: s.agentId,
        instructions: i === 0 ? s.label : `${s.label}\n\nThe previous step's result is in the input "previous".`,
        inputMapping: i === 0 ? {} : { previous: `$.nodes.${keys[i - 1]}.output` },
        outputFormat: "text",
      }));
      const edges = keys.slice(1).map((k, i) => ({ source: keys[i], target: k }));
      return toWorkflow(await backend.post<BWorkflow>("/workflows", { name: input.name, description: input.description, nodes, edges }));
    },
    duplicate: async (id) => toWorkflow(await backend.post<BWorkflow>(`/workflows/${id}/duplicate`)),
    run: async (id) => {
      await call(`/workflows/${id}/run`, { method: "POST", body: { input: {} }, idempotencyKey: crypto.randomUUID() });
      return toWorkflow(await backend.get<BWorkflow>(`/workflows/${id}`));
    },
    remove: (id) => backend.delete(`/workflows/${id}`),
  },

  sessions: {
    list: async () => {
      const [sessions, executions] = await Promise.all([
        backend.get<{ items: BSession[] }>("/browser-sessions", { pageSize: 100 }),
        backend.get<{ items: BExecution[] }>("/executions", { pageSize: 100 }),
      ]);
      const byId = new Map(executions.items.map((e) => [e.id, e]));
      return sessions.items.map((s) => toSession(s, byId.get(s.executionId)));
    },
    get: async (id) => {
      const s = await backend.get<BSession>(`/browser-sessions/${id}`);
      const e = await backend.get<BExecution>(`/executions/${s.executionId}`).catch(() => undefined);
      return toSession(s, e);
    },
    control: async (id, action) => {
      const s = await backend.get<BSession>(`/browser-sessions/${id}`);
      await backend.post(`/executions/${s.executionId}/control`, { action });
    },
  },

  executions: {
    list: async (q = {}) => {
      const status = q.status === "succeeded" ? "completed" : q.status === "running" ? undefined : q.status === "all" ? undefined : q.status;
      const items = await getAll<BExecution>("/executions", { agentId: q.agentId, status, search: q.search }, 3);
      const mapped = items.map(toExecution);
      return q.status === "running" ? mapped.filter((e) => e.status === "running") : mapped;
    },
    get: async (id) => {
      const [detail, events, logs, artifacts] = await Promise.all([
        backend.get<BExecution & { output: { format: string; content: unknown; summary?: string } | null; browserSessionId: string | null }>(`/executions/${id}`),
        backend.get<BEvent[]>(`/executions/${id}/events`, { limit: 2000 }),
        backend.get<{ id: number; level: string; source: string; message: string; createdAt: string }[]>(`/executions/${id}/logs`, { limit: 2000 }),
        backend.get<{ id: string; kind: string; name: string; meta: Json; createdAt: string; step: number | null }[]>(`/executions/${id}/artifacts`),
      ]);
      const exec = toExecution(detail);
      const screenshots: Screenshot[] = artifacts
        .filter((a) => a.kind === "screenshot")
        .map((a) => ({ id: a.id, url: str(a.meta.url), title: str(a.meta.title) || a.name, timestamp: a.createdAt, step: a.step ?? undefined }));
      const out = detail.output;
      return {
        ...exec,
        sessionId: detail.browserSessionId ?? undefined,
        steps: stepsFromEvents(events),
        logs: logs.map((l) => ({ id: String(l.id), level: LOG_LEVEL[l.level] ?? "info", message: l.message, timestamp: l.createdAt, source: l.source })),
        screenshots,
        output: out
          ? {
              format: out.format === "csv" ? "csv" : out.format === "json" ? "json" : out.format === "structured" ? "structured" : "text",
              content: typeof out.content === "string" ? out.content : JSON.stringify(out.content, null, 2),
              summary: out.summary ?? undefined,
            }
          : undefined,
      };
    },
  },

  credentials: {
    list: async () => (await backend.get<BCredential[]>("/api-keys")).map(toCredential),
    create: async (input) =>
      toCredential(await backend.post<BCredential>("/api-keys", { provider: input.provider, name: input.name, apiKey: input.apiKey || undefined, baseUrl: input.baseUrl || undefined, testConnection: true })),
    update: async (id, input) =>
      toCredential(await backend.patch<BCredential>(`/api-keys/${id}`, { name: input.name, apiKey: input.apiKey || undefined, baseUrl: input.baseUrl || undefined })),
    remove: (id) => backend.delete(`/api-keys/${id}`),
    test: async (id) => {
      await backend.post(`/api-keys/${id}/test`);
      const all = await backend.get<BCredential[]>("/api-keys");
      const cred = all.find((c) => c.id === id);
      if (!cred) throw new Error("Key not found");
      return toCredential(cred);
    },
  },

  integrations: {
    list: async () => {
      const items = await backend.get<{ provider: BProvider; status: Integration["status"]; credentialCount: number }[]>("/integrations");
      const result: Integration[] = items.map((i) => ({
        status: i.status,
        credentialCount: i.credentialCount,
        provider: {
          id: i.provider.id,
          name: i.provider.name,
          description: i.provider.description,
          website: PROVIDER_SITES[i.provider.id],
          requiresApiKey: i.provider.requiresApiKey,
          supportsBaseUrl: i.provider.supportsBaseUrl,
          defaultBaseUrl: i.provider.defaultBaseUrl ?? undefined,
          keyPrefix: i.provider.keyPrefix ?? undefined,
          models: i.provider.models.map((m) => ({ id: m.id, name: m.name, contextWindow: m.contextWindow ?? undefined, supportsTools: m.supportsTools })),
        },
      }));
      registerCatalog(result.map((i) => i.provider));
      return result;
    },
  },

  analytics: {
    overview: async (): Promise<OverviewStats> => {
      const o = await backend.get<Json>("/analytics/overview");
      return {
        totalAgents: num(o.totalAgents),
        activeAgents: num(o.activeAgents),
        totalTasks: num(o.totalTasks),
        tasksCompleted: num(o.tasksCompleted),
        tasksFailed: num(o.tasksFailed),
        runningExecutions: num(o.executionsRunning),
        totalSessions: num(o.totalBrowserSessions),
        liveSessions: num(o.liveBrowserSessions),
      };
    },
    summary: async (range): Promise<AnalyticsSummary> => {
      const s = await backend.get<{
        totals: Json;
        daily: Json[];
        providers: Json[];
        agents: Json[];
      }>("/analytics/summary", { range });
      const tokens = (j: Json) => num(j.inputTokens) + num(j.outputTokens);
      return {
        totalExecutions: num(s.totals.executions),
        succeeded: num(s.totals.succeeded),
        failed: num(s.totals.failed),
        avgDurationSeconds: num(s.totals.avgDurationSeconds),
        totalTokens: tokens(s.totals),
        totalCostUsd: num(s.totals.costUsd),
        daily: s.daily.map((d) => ({ date: str(d.date), succeeded: num(d.succeeded), failed: num(d.failed), tokens: tokens(d), avgDurationSeconds: num(d.avgDurationSeconds) })),
        providers: s.providers.map((p) => ({ provider: str(p.provider) || "unknown", model: str(p.model) || "unknown", executions: num(p.executions), tokens: tokens(p), costUsd: num(p.costUsd) })),
        agents: s.agents.map((a) => ({
          agentId: str(a.agentId),
          name: str(a.name),
          executions: num(a.executions),
          successRate: num(a.successRate),
          avgDurationSeconds: num(a.avgDurationSeconds),
          tokens: tokens(a),
        })),
      };
    },
  },

  activity: {
    list: async (limit = 20) => (await backend.get<BActivity[]>("/analytics/activity", { limit })).map(toActivity).filter((a): a is ActivityEvent => a !== null),
  },

  notifications: {
    list: attentionItems,
    markRead: async (id) => {
      const ids = readIds();
      ids.add(id);
      saveReadIds(ids);
    },
    markAllRead: async () => {
      const ids = readIds();
      for (const n of await attentionItems()) ids.add(n.id);
      saveReadIds(ids);
    },
  },

  team: {
    list: async () => {
      const [members, invites] = await Promise.all([
        backend.get<BMember[]>("/workspaces/current/members"),
        backend.get<{ id: string; email: string; role: TeamMember["role"]; createdAt: string }[]>("/workspaces/current/invitations").catch(() => []),
      ]);
      return [
        ...members.map(toMember),
        ...invites.map((i) => ({ id: i.id, name: i.email, email: i.email, role: i.role, status: "invited" as const, joinedAt: i.createdAt })),
      ];
    },
    invite: async (email, role) => {
      const r = await backend.post<{ status: "added" | "invited" }>("/workspaces/current/members", { email, role });
      return { status: r.status };
    },
    updateRole: async (id, role) => toMember(await backend.patch<BMember>(`/workspaces/current/members/${id}`, { role })),
    remove: (m) => backend.delete(m.status === "invited" ? `/workspaces/current/invitations/${m.id}` : `/workspaces/current/members/${m.id}`),
  },

  settings: {
    get: async () => {
      const [s, ws] = await Promise.all([backend.get<BSettings>("/settings"), currentWorkspace()]);
      return toSettings(s, ws);
    },
    update: async (patch) => {
      let ws = await currentWorkspace();
      if (patch.workspaceName !== undefined || patch.workspaceSlug !== undefined) {
        ws = await backend.patch<Workspace>(`/workspaces/${ws.id}`, { name: patch.workspaceName, slug: patch.workspaceSlug });
      }
      const body: Json = {};
      for (const k of ["timezone", "defaultProvider", "defaultModel", "notifications", "security", "limits"] as const) if (patch[k] !== undefined) body[k] = patch[k];
      const s = Object.keys(body).length ? await backend.patch<BSettings>("/settings", body) : await backend.get<BSettings>("/settings");
      return toSettings(s, ws);
    },
  },

  account: {
    me: async (): Promise<User> => {
      const [u, ws] = await Promise.all([backend.get<BUser>("/users/me"), currentWorkspace()]);
      return toUser(u, ws);
    },
    workspaces: () => backend.get<Workspace[]>("/workspaces"),
    updateProfile: async ({ name, emailNotifications }) => {
      const body = { ...(name !== undefined ? { fullName: name } : {}), ...(emailNotifications !== undefined ? { emailNotifications } : {}) };
      const [u, ws] = await Promise.all([backend.patch<BUser>("/users/me", body), currentWorkspace()]);
      return toUser(u, ws);
    },
    changePassword: async (input) => {
      await backend.post("/users/me/password", input);
    },
    mfaStatus: () => backend.get<MfaStatus>("/users/me/mfa"),
    mfaSetup: () => backend.post<{ secret: string; otpauthUri: string }>("/users/me/mfa/setup", {}),
    mfaEnable: async (code) => (await backend.post<{ recoveryCodes: string[] }>("/users/me/mfa/enable", { code })).recoveryCodes,
    mfaDisable: async (input) => {
      await backend.post("/users/me/mfa/disable", input);
    },
    mfaRegenerateRecoveryCodes: async (code) =>
      (await backend.post<{ recoveryCodes: string[] }>("/users/me/mfa/recovery-codes", { code })).recoveryCodes,
    identities: () => backend.get<ConnectedAccount[]>("/users/me/identities"),
    unlinkIdentity: (id) => backend.delete(`/users/me/identities/${id}`),
    deleteWorkspace: (id) => backend.delete(`/workspaces/${id}`),
  },
};

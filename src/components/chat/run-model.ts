/**
 * Folds a run's event stream into what the chat and the browser panel show.
 * Pure functions: the same events always produce the same view.
 */
import type { Awaiting, RunEvent, RunStatus } from "@/lib/backend/types";

export type StepKind = "thought" | "action" | "warning" | "system";

export interface Step {
  key: string;
  kind: StepKind;
  text: string;
  detail?: string;
  /** For actions: pending until `agent.action_completed`. */
  state?: "pending" | "ok" | "failed";
  at: string;
}

export interface RunView {
  status: RunStatus | null;
  steps: Step[];
  sessionId: string | null;
  /** Live view is possible (headed browser, connected, not yet disconnected). */
  browserLive: boolean;
  url: string | null;
  title: string | null;
  takeover: boolean;
  awaiting: Awaiting | null;
  lastScreenshotId: string | null;
  summary: string | null;
  error: { code: string; message: string } | null;
}

const ACTION_TEXT: Record<string, (d: Record<string, unknown>) => string> = {
  browser_navigate: (d) => `Opening ${shortUrl(String(d.url ?? ""))}`,
  browser_navigate_back: () => "Going back",
  browser_click: (d) => `Clicking ${quote(d.element) || "an element"}`,
  browser_hover: (d) => `Hovering over ${quote(d.element) || "an element"}`,
  browser_type: (d) => `Typing into ${quote(d.element) || "a field"}`,
  browser_fill_form: () => "Filling in the form",
  browser_select_option: (d) => `Choosing an option in ${quote(d.element) || "a list"}`,
  browser_press_key: () => "Pressing a key",
  browser_snapshot: () => "Reading the page",
  browser_take_screenshot: () => "Taking a screenshot",
  browser_wait_for: () => "Waiting for the page",
  browser_tabs: () => "Switching tabs",
  browser_evaluate: () => "Running a script on the page",
  browser_file_upload: () => "Uploading a file",
  browser_handle_dialog: () => "Handling a dialog",
};

const ERROR_TEXT: Record<string, string> = {
  unsafe_url: "Blocked a navigation that isn't allowed",
  domain_not_allowed: "Blocked a site outside the workspace's allowed domains",
  unsafe_redirect: "Blocked a redirect to a disallowed address",
  tool_not_permitted: "Tried a tool this agent isn't allowed to use",
};

/** Plain-language versions of run failure codes. */
export const FAILURE_TEXT: Record<string, string> = {
  provider_auth_failed: "The LLM provider rejected this agent's API key. Update the key and try again.",
  provider_rate_limited: "The LLM provider is rate-limiting this key. Try again in a minute.",
  provider_unavailable: "The LLM provider isn't responding right now. Try again shortly.",
  provider_error: "The LLM provider returned an error.",
  credential_invalid: "This agent's API key isn't valid anymore. Update it and try again.",
  credential_missing: "This agent has no API key. Add one and try again.",
  max_steps_reached: "The agent hit its step limit before finishing.",
  max_browser_actions: "The agent hit its browser action limit before finishing.",
  execution_timeout: "The task ran out of time.",
  token_budget_exceeded: "The agent used up its token budget.",
  loop_detected: "The agent kept repeating the same action, so it was stopped.",
  no_progress: "The agent stopped making progress. If this keeps happening, try a model that's better at tool calling.",
  unverified_result:
    "The model claimed to do things it never actually did (it wrote tool calls as text instead of using the browser). Try a model that's better at tool calling.",
  approval_timeout: "Nobody responded to the agent's request in time.",
  browser_start_failed: "Couldn't start a browser for this task.",
  worker_lost: "The worker running this task stopped responding.",
  cancelled: "Stopped.",
  output_invalid: "The agent couldn't produce a valid answer.",
  incomplete: "The agent ended without finishing the task.",
};

function quote(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? `“${s.length > 60 ? `${s.slice(0, 60)}…` : s}”` : "";
}

export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    const s = `${u.hostname.replace(/^www\./, "")}${path}`;
    return s.length > 60 ? `${s.slice(0, 60)}…` : s;
  } catch {
    return url.length > 60 ? `${url.slice(0, 60)}…` : url;
  }
}

const STATUS_FOR_EVENT: Record<string, RunStatus> = {
  "execution.queued": "queued",
  "execution.started": "running",
  "execution.resumed": "running",
  "execution.paused": "paused",
  "execution.waiting_for_approval": "waiting_for_approval",
  "execution.completed": "completed",
  "execution.failed": "failed",
  "execution.cancelled": "cancelled",
};

export function buildRunView(events: RunEvent[], initialStatus: RunStatus | null): RunView {
  const view: RunView = {
    status: initialStatus,
    steps: [],
    sessionId: null,
    browserLive: false,
    url: null,
    title: null,
    takeover: false,
    awaiting: null,
    lastScreenshotId: null,
    summary: null,
    error: null,
  };
  const pendingAction = new Map<number, Step>();

  for (const ev of events) {
    const d = ev.data ?? {};
    const status = STATUS_FOR_EVENT[ev.event];
    if (status) view.status = status;
    const key = `${ev.executionId}:${ev.seq}`;

    switch (ev.event) {
      case "execution.started":
        view.steps.push({ key, kind: "system", text: "Started", at: ev.timestamp });
        break;
      case "browser.connected":
        view.sessionId = typeof d.sessionId === "string" ? d.sessionId : view.sessionId;
        view.browserLive = d.liveView === true;
        view.steps.push({ key, kind: "system", text: "Browser ready", at: ev.timestamp });
        break;
      case "browser.disconnected":
        view.browserLive = false;
        view.takeover = false;
        break;
      case "browser.url_changed":
        view.url = typeof d.url === "string" ? d.url : view.url;
        view.title = typeof d.title === "string" ? d.title : view.title;
        break;
      case "browser.takeover_started":
        view.takeover = true;
        view.steps.push({ key, kind: "system", text: "You took control of the browser", at: ev.timestamp });
        break;
      case "browser.takeover_ended":
        view.takeover = false;
        view.steps.push({ key, kind: "system", text: "Control handed back to the agent", at: ev.timestamp });
        break;
      case "agent.thinking":
        if (typeof d.thought === "string" && d.thought.trim()) {
          view.steps.push({ key, kind: "thought", text: d.thought.trim(), at: ev.timestamp });
        }
        break;
      case "agent.action_started": {
        const action = String(d.action ?? "");
        const text = (ACTION_TEXT[action] ?? (() => action.replace(/^browser_/, "").replace(/_/g, " ")))(d);
        const step: Step = { key, kind: "action", text, state: "pending", at: ev.timestamp };
        if (typeof d.step === "number") pendingAction.set(d.step, step);
        view.steps.push(step);
        break;
      }
      case "agent.action_completed": {
        const step = typeof d.step === "number" ? pendingAction.get(d.step) : undefined;
        if (step) {
          step.state = d.ok === false ? "failed" : "ok";
          pendingAction.delete(d.step as number);
        }
        break;
      }
      case "agent.error": {
        const code = String(d.code ?? "");
        if (ERROR_TEXT[code]) view.steps.push({ key, kind: "warning", text: ERROR_TEXT[code], detail: typeof d.url === "string" ? d.url : undefined, at: ev.timestamp });
        break;
      }
      case "screenshot.created":
        if (typeof d.artifactId === "string") view.lastScreenshotId = d.artifactId;
        break;
      case "execution.waiting_for_approval":
        view.awaiting = {
          category: String(d.category ?? "help"),
          reason: String(d.reason ?? ""),
          tool: typeof d.tool === "string" ? d.tool : undefined,
          arguments: (d.arguments as Record<string, unknown>) ?? undefined,
        };
        break;
      case "execution.resumed":
        view.awaiting = null;
        break;
      case "execution.paused":
        view.steps.push({ key, kind: "system", text: "Paused", at: ev.timestamp });
        break;
      case "execution.completed":
        view.summary = typeof d.summary === "string" ? d.summary : null;
        view.browserLive = false;
        break;
      case "execution.failed":
      case "execution.cancelled":
        view.error = { code: String(d.code ?? (ev.event === "execution.cancelled" ? "cancelled" : "failed")), message: String(d.message ?? d.reason ?? "") };
        view.browserLive = false;
        view.awaiting = null;
        break;
    }
  }
  // Any action still pending when the run ended didn't finish.
  if (view.status && !["queued", "running", "paused", "waiting_for_approval"].includes(view.status)) {
    for (const step of pendingAction.values()) step.state = "failed";
  }
  return view;
}

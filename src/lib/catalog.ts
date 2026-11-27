import type { AgentToolId, BrowserConfig, LLMProvider, LLMProviderId } from "@/types";

/**
 * Display details for LLM providers (names, descriptions, links). The model
 * lists come from the backend catalog (`/integrations`), which is what the
 * backend validates agents against; `registerCatalog` fills them in.
 */
const PROVIDER_INFO: Record<string, LLMProvider> = {
  openai: {
    id: "openai",
    name: "OpenAI",
    description: "GPT-4.1 and o-series reasoning models with strong tool use.",
    website: "https://platform.openai.com",
    requiresApiKey: true,
    keyPrefix: "sk-",
    models: [],
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    description: "Claude models, tuned for careful multi-step computer use.",
    website: "https://console.anthropic.com",
    requiresApiKey: true,
    keyPrefix: "sk-ant-",
    models: [],
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    description: "Gemini models with long context and native multimodality.",
    website: "https://aistudio.google.com",
    requiresApiKey: true,
    keyPrefix: "AIza",
    models: [],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    description: "One key for hundreds of hosted models with automatic fallbacks.",
    website: "https://openrouter.ai",
    requiresApiKey: true,
    keyPrefix: "sk-or-",
    models: [],
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    description: "Run open models on your own hardware. No data leaves your network.",
    website: "https://ollama.com",
    requiresApiKey: false,
    supportsBaseUrl: true,
    models: [],
  },
};

/** Provider details for any id, including ones this UI doesn't know yet. */
export function providerInfo(id: LLMProviderId): LLMProvider {
  return PROVIDER_INFO[id] ?? { id, name: id, description: "", requiresApiKey: true, models: [] };
}

/** Known providers, in display order (before the backend catalog has loaded). */
export function providerList(): LLMProvider[] {
  return Object.values(PROVIDER_INFO);
}

/** Merge the backend's catalog (models, flags) into the display details. */
export function registerCatalog(providers: LLMProvider[]): void {
  for (const p of providers) {
    const known = PROVIDER_INFO[p.id];
    PROVIDER_INFO[p.id] = { ...p, name: known?.name ?? p.name, description: known?.description || p.description, website: p.website ?? known?.website };
  }
}

export function modelName(provider: LLMProviderId, modelId: string): string {
  return providerInfo(provider).models.find((m) => m.id === modelId)?.name ?? modelId;
}

/** A model the backend catalog lists for every fresh install. */
export const DEFAULT_PROVIDER: LLMProviderId = "openai";
export const DEFAULT_MODEL = "gpt-4.1";

export interface ToolDefinition {
  id: AgentToolId;
  name: string;
  description: string;
  /** Risky tools are off by default and flagged in the UI. */
  risk: "low" | "medium" | "high";
  defaultEnabled: boolean;
}

export const TOOLS: ToolDefinition[] = [
  { id: "navigate", name: "Navigate to URL", description: "Open pages and follow links.", risk: "low", defaultEnabled: true },
  { id: "click", name: "Click elements", description: "Click buttons, links and other interactive elements.", risk: "low", defaultEnabled: true },
  { id: "type", name: "Type text", description: "Type into inputs and search boxes.", risk: "low", defaultEnabled: true },
  { id: "fill_form", name: "Fill forms", description: "Fill and submit multi-field forms.", risk: "medium", defaultEnabled: true },
  { id: "screenshot", name: "Take screenshots", description: "Capture the viewport or full page.", risk: "low", defaultEnabled: true },
  { id: "extract", name: "Extract page content", description: "Read text, tables and structured data from the DOM.", risk: "low", defaultEnabled: true },
  { id: "download", name: "Download files", description: "Save files linked from pages to session storage.", risk: "medium", defaultEnabled: false },
  { id: "execute_js", name: "Execute JavaScript", description: "Run arbitrary scripts in the page context. Use with caution.", risk: "high", defaultEnabled: false },
  { id: "read_browser_info", name: "Read browser state", description: "Read console messages, network requests and open tabs.", risk: "low", defaultEnabled: true },
];

export const TOOL_MAP = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<
  AgentToolId,
  ToolDefinition
>;

/** Human label for a browser tool name from the runtime (e.g. "browser_click" → "Click"). */
export function toolLabel(tool: string): string {
  const name = tool.replace(/^browser_/, "").replace(/_/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const DEFAULT_TOOLS: AgentToolId[] = TOOLS.filter((t) => t.defaultEnabled).map((t) => t.id);

export const DEFAULT_BROWSER_CONFIG: BrowserConfig = {
  // Headed, so the run can be watched (and taken over) live.
  headless: false,
  browser: "chromium",
  timeoutSeconds: 60,
  maxNavigationSteps: 25,
  persistSession: false,
  captureScreenshots: true,
  viewport: { width: 1280, height: 800 },
};

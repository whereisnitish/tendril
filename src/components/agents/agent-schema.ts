import { z } from "zod";
import { DEFAULT_BROWSER_CONFIG, DEFAULT_MODEL, DEFAULT_PROVIDER, DEFAULT_TOOLS, TOOLS } from "@/lib/catalog";
import type { Agent, AgentColor, AgentIcon, AgentInput, AgentToolId } from "@/types";

const ICONS = ["bot", "search", "shopping-cart", "chart", "file-text", "globe", "mail", "shield", "database", "zap"] as const satisfies readonly AgentIcon[];
const COLORS = ["violet", "blue", "emerald", "amber", "rose", "cyan"] as const satisfies readonly AgentColor[];
const TOOL_IDS = TOOLS.map((t) => t.id) as [AgentToolId, ...AgentToolId[]];

export const agentSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60, "Keep the name under 60 characters"),
  description: z.string().trim().min(10, "Describe what this agent does (10+ characters)").max(240, "Keep the description under 240 characters"),
  icon: z.enum(ICONS),
  color: z.enum(COLORS),
  systemInstructions: z
    .string()
    .trim()
    .min(20, "Give the agent at least a sentence of instructions")
    .max(4000, "Instructions are limited to 4,000 characters"),
  llm: z
    .object({
      provider: z.string().min(1, "Choose a provider"),
      model: z.string().min(1, "Select a model"),
      credentialId: z.string().nullable(),
      temperature: z.number().min(0).max(2),
      maxSteps: z.number({ error: "Enter a number" }).int().min(1, "At least 1 step").max(200, "At most 200 steps"),
    })
    .refine((v) => !!v.credentialId, {
      message: "Select a saved key (or Ollama server) for this provider",
      path: ["credentialId"],
    }),
  browser: z.object({
    headless: z.boolean(),
    browser: z.enum(["chromium"]),
    timeoutSeconds: z.number({ error: "Enter a number" }).int().min(5, "Minimum 5 seconds").max(120, "Maximum 120 seconds"),
    maxNavigationSteps: z.number({ error: "Enter a number" }).int().min(1, "At least 1 action").max(500, "At most 500 actions"),
    persistSession: z.boolean(),
    captureScreenshots: z.boolean(),
    viewport: z.object({ width: z.number().int(), height: z.number().int() }),
  }),
  tools: z.array(z.enum(TOOL_IDS)).min(1, "Enable at least one tool"),
  requireApproval: z.boolean(),
});

export type AgentFormValues = z.infer<typeof agentSchema>;

export const ICON_OPTIONS = ICONS;
export const COLOR_OPTIONS = COLORS;

export function defaultAgentValues(): AgentFormValues {
  return {
    name: "",
    description: "",
    icon: "bot",
    color: "violet",
    systemInstructions:
      "You are a careful browser automation agent.\n\n- Prefer stable selectors (roles, labels, data attributes).\n- Never submit payments or enter credentials unless explicitly instructed.\n- If a page requires login or a CAPTCHA, stop and request human takeover.",
    llm: { provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL, credentialId: null, temperature: 0.2, maxSteps: 40 },
    browser: { ...DEFAULT_BROWSER_CONFIG, viewport: { ...DEFAULT_BROWSER_CONFIG.viewport } },
    tools: [...DEFAULT_TOOLS],
    requireApproval: true,
  };
}

export function agentToValues(agent: Agent): AgentFormValues {
  return {
    name: agent.name,
    description: agent.description,
    icon: agent.icon,
    color: agent.color,
    systemInstructions: agent.systemInstructions,
    llm: { ...agent.llm },
    browser: { ...agent.browser, viewport: { ...agent.browser.viewport } },
    tools: [...agent.tools],
    requireApproval: agent.requireApproval,
  };
}

export function valuesToInput(values: AgentFormValues): AgentInput {
  return { ...values, name: values.name.trim(), description: values.description.trim() };
}

/** Fields validated before leaving each step. */
export const STEP_FIELDS = [
  ["name", "description", "icon", "color", "systemInstructions"],
  ["llm"],
  ["browser"],
  ["tools"],
  [],
] as const;

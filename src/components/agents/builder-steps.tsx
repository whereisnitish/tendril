"use client";

import { Check, Eye, EyeOff, KeyRound, Lock, Pencil, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { Controller, useFormContext, useWatch, type FieldErrors } from "react-hook-form";
import { AGENT_COLORS, AGENT_ICONS, AgentAvatar } from "@/components/shared/agent-avatar";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCredentials, useIntegrations } from "@/hooks/api/use-credentials";
import { modelName, providerList, providerInfo, TOOL_MAP, TOOLS } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import type { AgentToolId, LLMProviderId } from "@/types";
import { COLOR_OPTIONS, ICON_OPTIONS, type AgentFormValues } from "./agent-schema";
import { Field, SectionTitle, SwitchRow } from "./builder-fields";

const NONE = "__none__";

/* ------------------------------------------------------------ Step 1 */

export function BasicStep() {
  const { register, control, formState } = useFormContext<AgentFormValues>();
  const { errors } = formState;
  const [icon, color, name] = useWatch({ control, name: ["icon", "color", "name"] });

  return (
    <div className="space-y-6">
      <SectionTitle title="Basic information" description="Give your agent an identity your team will recognise in runs and logs." />

      <div className="flex items-center gap-4 rounded-xl border bg-background/40 p-4">
        <AgentAvatar icon={icon} color={color} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{name || "Untitled agent"}</p>
          <p className="text-xs text-muted-foreground">Preview of how this agent appears across the workspace</p>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Agent name" htmlFor="name" error={errors.name?.message} className="sm:col-span-2">
          <Input id="name" placeholder="e.g. Lead Research Agent" aria-invalid={!!errors.name} {...register("name")} />
        </Field>
        <Field
          label="Description"
          htmlFor="description"
          error={errors.description?.message}
          hint="Shown on agent cards. What websites does it work on and what does it produce?"
          className="sm:col-span-2"
        >
          <Textarea
            id="description"
            rows={2}
            placeholder="Finds B2B companies in public directories and extracts firmographics."
            aria-invalid={!!errors.description}
            {...register("description")}
          />
        </Field>

        <Field label="Icon">
          <Controller
            control={control}
            name="icon"
            render={({ field }) => (
              <div role="radiogroup" aria-label="Agent icon" className="grid grid-cols-5 gap-2">
                {ICON_OPTIONS.map((opt) => {
                  const Icon = AGENT_ICONS[opt];
                  const selected = field.value === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={opt}
                      onClick={() => field.onChange(opt)}
                      className={cn(
                        "flex h-9 items-center justify-center rounded-lg border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        selected && "border-primary bg-primary/10 text-primary",
                      )}
                    >
                      <Icon className="size-4" />
                    </button>
                  );
                })}
              </div>
            )}
          />
        </Field>

        <Field label="Color">
          <Controller
            control={control}
            name="color"
            render={({ field }) => (
              <div role="radiogroup" aria-label="Agent color" className="flex flex-wrap gap-2">
                {COLOR_OPTIONS.map((opt) => {
                  const selected = field.value === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={opt}
                      onClick={() => field.onChange(opt)}
                      className={cn(
                        "flex size-9 items-center justify-center rounded-lg ring-1 ring-inset transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        AGENT_COLORS[opt],
                        selected && "ring-2 ring-foreground/70",
                      )}
                    >
                      {selected && <Check className="size-4" />}
                    </button>
                  );
                })}
              </div>
            )}
          />
        </Field>

        <Field
          label="System instructions"
          htmlFor="systemInstructions"
          error={errors.systemInstructions?.message}
          hint="Rules the agent follows on every task. Task-specific instructions are added when you create a task."
          className="sm:col-span-2"
        >
          <Textarea
            id="systemInstructions"
            rows={7}
            className="font-mono text-xs leading-relaxed"
            aria-invalid={!!errors.systemInstructions}
            {...register("systemInstructions")}
          />
        </Field>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ Step 2 */

export function LlmStep() {
  const { control, setValue, register, formState } = useFormContext<AgentFormValues>();
  const errors = formState.errors.llm;
  const provider = useWatch({ control, name: "llm.provider" });
  const temperature = useWatch({ control, name: "llm.temperature" });
  const { data: credentials, isPending } = useCredentials();
  // Loads the backend's model catalog (and re-renders once it's registered).
  const integrations = useIntegrations();
  const providerCreds = (credentials ?? []).filter((c) => c.provider === provider);
  const info = providerInfo(provider);
  const models = info.models.filter((m) => m.supportsTools !== false);

  function selectProvider(id: LLMProviderId) {
    if (id === provider) return;
    setValue("llm.provider", id, { shouldDirty: true });
    setValue("llm.model", providerInfo(id).models.find((m) => m.supportsTools !== false)?.id ?? "", { shouldDirty: true });
    const preferred = (credentials ?? []).find((c) => c.provider === id && c.status === "connected") ?? (credentials ?? []).find((c) => c.provider === id);
    setValue("llm.credentialId", preferred?.id ?? null, { shouldDirty: true, shouldValidate: formState.isSubmitted });
  }

  return (
    <div className="space-y-6">
      <SectionTitle title="LLM configuration" description="Choose the model that plans and decides each browser action. You bring your own key." />

      <div role="radiogroup" aria-label="LLM provider" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {(integrations.data?.map((i) => i.provider) ?? providerList()).map((p) => {
          const selected = p.id === provider;
          const connected = (credentials ?? []).some((c) => c.provider === p.id && c.status === "connected");
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => selectProvider(p.id)}
              className={cn(
                "relative flex flex-col items-start gap-2 rounded-xl border bg-background/40 p-3 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                selected && "border-primary bg-primary/[0.07] ring-1 ring-primary/40",
              )}
            >
              <ProviderLogo provider={p.id} size="md" />
              <span className="text-sm font-medium">{p.name}</span>
              <span className={cn("text-[11px]", connected ? "text-success" : "text-muted-foreground")}>
                {connected ? (p.requiresApiKey ? "Key connected" : "Server connected") : p.requiresApiKey ? "No key yet" : "No server yet"}
              </span>
              {selected && <Check className="absolute top-3 right-3 size-4 text-primary" />}
            </button>
          );
        })}
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Model" error={errors?.model?.message}>
          <Controller
            control={control}
            name="llm.model"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label="Model">
                  <SelectValue placeholder="Select a model" />
                </SelectTrigger>
                <SelectContent>
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                      {m.contextWindow ? <span className="ml-auto pl-3 text-xs text-muted-foreground">{Math.round(m.contextWindow / 1000)}K ctx</span> : null}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>

        <Field
          label={info.requiresApiKey ? "API key" : "Server"}
          error={errors?.credentialId?.message}
          hint={info.requiresApiKey ? "Keys are stored encrypted server-side and only ever shown masked." : "The Ollama server this agent uses (saved under API Keys)."}
        >
          {isPending ? (
            <Skeleton className="h-8 w-full" />
          ) : providerCreds.length === 0 ? (
            <div className="flex h-8 items-center justify-between gap-2 rounded-lg border border-dashed px-2.5 text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                <KeyRound className="size-3.5" /> No {info.name} keys saved
              </span>
              <Link href="/dashboard/api-keys" className="font-medium text-primary hover:underline">
                Add key
              </Link>
            </div>
          ) : (
            <Controller
              control={control}
              name="llm.credentialId"
              render={({ field }) => (
                <Select value={field.value ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)}>
                  <SelectTrigger className="w-full" aria-label="API key" aria-invalid={!!errors?.credentialId}>
                    <SelectValue placeholder="Select a saved key" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE} disabled>
                      Select a saved key
                    </SelectItem>
                    {providerCreds.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        <Lock className="size-3.5 text-muted-foreground" />
                        {c.name}
                        <span className="font-mono text-xs text-muted-foreground">{c.maskedKey}</span>
                        {c.status === "invalid" && <span className="text-xs text-destructive">invalid</span>}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>

        <Field label={<>Temperature <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{temperature.toFixed(1)}</span></>} hint="Lower is more deterministic. 0.0–0.3 works best for browser automation.">
          <Controller
            control={control}
            name="llm.temperature"
            render={({ field }) => (
              <Slider
                aria-label="Temperature"
                min={0}
                max={2}
                step={0.1}
                value={[field.value]}
                onValueChange={([v]) => field.onChange(Number(v.toFixed(1)))}
                className="py-2"
              />
            )}
          />
        </Field>

        <Field label="Maximum execution steps" htmlFor="maxSteps" error={errors?.maxSteps?.message} hint="The agent stops after this many reasoning + action steps.">
          <Input id="maxSteps" type="number" min={1} max={200} aria-invalid={!!errors?.maxSteps} {...register("llm.maxSteps", { valueAsNumber: true })} />
        </Field>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ Step 3 */

const BROWSERS = [
  { id: "chromium", name: "Chromium", available: true },
  { id: "firefox", name: "Firefox", available: false },
  { id: "webkit", name: "WebKit", available: false },
] as const;

export function BrowserStep() {
  const { control, register, formState } = useFormContext<AgentFormValues>();
  const errors = formState.errors.browser;

  return (
    <div className="space-y-6">
      <SectionTitle title="Browser configuration" description="How the Playwright browser is launched for every run of this agent." />

      <Controller
        control={control}
        name="browser.headless"
        render={({ field }) => (
          <div role="radiogroup" aria-label="Browser mode" className="grid gap-2 sm:grid-cols-2">
            {[
              { value: true, title: "Headless", desc: "Fastest. Watch via the live session viewer.", icon: EyeOff },
              { value: false, title: "Headed", desc: "Full browser UI. Best for human takeover and debugging.", icon: Eye },
            ].map((opt) => {
              const selected = field.value === opt.value;
              return (
                <button
                  key={opt.title}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => field.onChange(opt.value)}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border bg-background/40 p-4 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    selected && "border-primary bg-primary/[0.07] ring-1 ring-primary/40",
                  )}
                >
                  <opt.icon className={cn("mt-0.5 size-4", selected ? "text-primary" : "text-muted-foreground")} />
                  <span>
                    <span className="block text-sm font-medium">{opt.title}</span>
                    <span className="block text-xs text-muted-foreground">{opt.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      />

      <div className="grid gap-5 sm:grid-cols-3">
        <Field label="Browser">
          <Controller
            control={control}
            name="browser.browser"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label="Browser">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BROWSERS.map((b) => (
                    <SelectItem key={b.id} value={b.id} disabled={!b.available}>
                      {b.name}
                      {!b.available && <span className="text-xs text-muted-foreground">Coming soon</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
        <Field label="Page load timeout (seconds)" htmlFor="timeoutSeconds" error={errors?.timeoutSeconds?.message} hint="How long to wait for a page to load.">
          <Input id="timeoutSeconds" type="number" min={5} max={120} aria-invalid={!!errors?.timeoutSeconds} {...register("browser.timeoutSeconds", { valueAsNumber: true })} />
        </Field>
        <Field label="Max browser actions" htmlFor="maxNavigationSteps" error={errors?.maxNavigationSteps?.message} hint="Clicks, typing and page loads per run.">
          <Input
            id="maxNavigationSteps"
            type="number"
            min={1}
            max={500}
            aria-invalid={!!errors?.maxNavigationSteps}
            {...register("browser.maxNavigationSteps", { valueAsNumber: true })}
          />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Controller
          control={control}
          name="browser.persistSession"
          render={({ field }) => (
            <SwitchRow
              id="persistSession"
              title="Persist session"
              description="Keep cookies and local storage between runs (e.g. stay logged in)."
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="browser.captureScreenshots"
          render={({ field }) => (
            <SwitchRow
              id="captureScreenshots"
              title="Capture screenshots"
              description="Save a screenshot after key actions for the execution timeline."
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ Step 4 */

const RISK_BADGE = {
  low: "bg-muted text-muted-foreground",
  medium: "bg-warning/12 text-warning",
  high: "bg-destructive/12 text-destructive",
} as const;

export function ToolsStep() {
  const { control, formState } = useFormContext<AgentFormValues>();

  return (
    <div className="space-y-6">
      <SectionTitle title="Tools & permissions" description="Only enabled tools are exposed to the model. Grant the minimum this agent needs." />
      <Controller
        control={control}
        name="tools"
        render={({ field }) => {
          const value = field.value as AgentToolId[];
          const toggle = (id: AgentToolId, on: boolean) =>
            field.onChange(on ? [...value, id] : value.filter((t) => t !== id));
          return (
            <div className="divide-y rounded-xl border bg-background/40">
              {TOOLS.map((tool) => {
                const on = value.includes(tool.id);
                return (
                  <div key={tool.id} className="flex items-start justify-between gap-4 px-4 py-3">
                    <div className="min-w-0 space-y-0.5">
                      <label htmlFor={`tool-${tool.id}`} className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {tool.name}
                        <span className={cn("rounded px-1.5 py-px text-[10px] font-medium tracking-wide uppercase", RISK_BADGE[tool.risk])}>
                          {tool.risk} risk
                        </span>
                      </label>
                      <p className="text-xs text-muted-foreground">{tool.description}</p>
                      {tool.id === "execute_js" && on && (
                        <p className="flex items-center gap-1.5 pt-1 text-xs text-warning">
                          <TriangleExclamationPoint className="size-3.5" />
                          Arbitrary scripts can read page data and act as the user. Enable only for trusted sites.
                        </p>
                      )}
                    </div>
                    <Switch id={`tool-${tool.id}`} checked={on} onCheckedChange={(c) => toggle(tool.id, c)} className="mt-0.5" />
                  </div>
                );
              })}
            </div>
          );
        }}
      />
      {formState.errors.tools?.message && (
        <p className="text-xs text-destructive" role="alert">
          {formState.errors.tools.message}
        </p>
      )}
      <Controller
        control={control}
        name="requireApproval"
        render={({ field }) => (
          <SwitchRow
            id="requireApproval"
            title="Ask before sensitive actions"
            description="Pause for your approval before purchases, form submissions, deletions and messages."
            checked={field.value}
            onCheckedChange={field.onChange}
          />
        )}
      />
    </div>
  );
}

/* ------------------------------------------------------------ Step 5 */

function collectErrors(errors: FieldErrors<AgentFormValues>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [key, val] of Object.entries(errors)) {
    if (!val || typeof val !== "object") continue;
    if ("message" in val && typeof val.message === "string" && val.message) out.push(val.message);
    else if (key !== "ref") out.push(...collectErrors(val as FieldErrors<AgentFormValues>, `${prefix}${key}.`));
  }
  return out;
}

function ReviewSection({ title, step, onEdit, children }: { title: string; step: number; onEdit: (s: number) => void; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-background/40">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <h3 className="text-sm font-medium">{title}</h3>
        <Button type="button" variant="ghost" size="xs" onClick={() => onEdit(step)}>
          <Pencil /> Edit
        </Button>
      </div>
      <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">{children}</dl>
    </div>
  );
}

function Item({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

export function ReviewStep({ onEdit }: { onEdit: (step: number) => void }) {
  const { control, formState } = useFormContext<AgentFormValues>();
  const values = useWatch({ control }) as AgentFormValues;
  const { data: credentials } = useCredentials();
  const cred = credentials?.find((c) => c.id === values.llm.credentialId);
  const errors = collectErrors(formState.errors);

  return (
    <div className="space-y-6">
      <SectionTitle title="Review & create" description="Check the configuration. You can change any of this later." />

      {errors.length > 0 && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <p className="flex items-center gap-2 text-sm font-medium text-destructive">
            <TriangleExclamationPoint className="size-4" /> Fix {errors.length} issue{errors.length > 1 ? "s" : ""} before creating
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-6 text-xs text-muted-foreground">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <ReviewSection title="Basic information" step={0} onEdit={onEdit}>
        <Item label="Agent">
          <span className="flex items-center gap-2">
            <AgentAvatar icon={values.icon} color={values.color} size="sm" />
            <span className="font-medium">{values.name || <span className="text-muted-foreground">Not set</span>}</span>
          </span>
        </Item>
        <Item label="Description">{values.description || <span className="text-muted-foreground">Not set</span>}</Item>
        <Item label="System instructions" wide>
          <span className="line-clamp-3 font-mono text-xs whitespace-pre-line text-muted-foreground">{values.systemInstructions}</span>
        </Item>
      </ReviewSection>

      <ReviewSection title="LLM" step={1} onEdit={onEdit}>
        <Item label="Provider">
          <span className="flex items-center gap-2">
            <ProviderLogo provider={values.llm.provider} size="xs" /> {providerInfo(values.llm.provider).name}
          </span>
        </Item>
        <Item label="Model">{modelName(values.llm.provider, values.llm.model)}</Item>
        <Item label="API key">
          {!providerInfo(values.llm.provider).requiresApiKey ? (
            "Not required"
          ) : cred ? (
            <span>
              {cred.name} <span className="font-mono text-xs text-muted-foreground">{cred.maskedKey}</span>
            </span>
          ) : (
            <span className="text-destructive">Not selected</span>
          )}
        </Item>
        <Item label="Temperature · Max steps">
          {values.llm.temperature.toFixed(1)} · {Number.isFinite(values.llm.maxSteps) ? values.llm.maxSteps : "—"}
        </Item>
      </ReviewSection>

      <ReviewSection title="Browser" step={2} onEdit={onEdit}>
        <Item label="Mode">{values.browser.headless ? "Headless" : "Headed"} · Chromium</Item>
        <Item label="Timeout · Navigation budget">
          {values.browser.timeoutSeconds}s · {values.browser.maxNavigationSteps} steps
        </Item>
        <Item label="Session persistence">{values.browser.persistSession ? "On" : "Off"}</Item>
        <Item label="Screenshots">{values.browser.captureScreenshots ? "Captured after key actions" : "Off"}</Item>
      </ReviewSection>

      <ReviewSection title="Tools & permissions" step={3} onEdit={onEdit}>
        <Item label={`${values.tools.length} of ${TOOLS.length} tools enabled`} wide>
          <span className="mt-1 flex flex-wrap gap-1.5">
            {values.tools.map((t) => (
              <Badge key={t} variant={TOOL_MAP[t].risk === "high" ? "destructive" : "secondary"}>
                {TOOL_MAP[t].name}
              </Badge>
            ))}
          </span>
        </Item>
      </ReviewSection>
    </div>
  );
}

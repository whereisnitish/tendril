"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Braces,
  Camera,
  CalendarClock,
  FileText,
  Globe,
  Info,
  LoaderCircle,
  Plus,
  Sheet as SheetIcon,
  ShieldCheck,
  Sparkles,
  Timer,
  TriangleExclamationPoint,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { AgentStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAgents } from "@/hooks/api/use-agents";
import { useCreateTask } from "@/hooks/api/use-tasks";
import { modelName, TOOL_MAP } from "@/lib/catalog";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Agent, OutputFormat, TaskInput, TaskPriority } from "@/types";

/* ------------------------------------------------------------------ schema */

const PRIORITIES: TaskPriority[] = ["low", "medium", "high", "urgent"];

const schema = z
  .object({
    name: z.string().trim().min(3, "Give the task a name (at least 3 characters)").max(120, "Keep the name under 120 characters"),
    instructions: z.string().trim().min(15, "Describe what the agent should do (at least 15 characters)").max(4000),
    targetUrl: z.url({ protocol: /^https?$/, error: "Enter a valid http(s) URL, e.g. https://example.com" }),
    agentId: z.string().min(1, "Select an agent to run this task"),
    variables: z.array(
      z.object({
        key: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Letters, numbers and _ only"),
        value: z.string().max(500),
      }),
    ),
    priority: z.enum(["low", "medium", "high", "urgent"]),
    maxRetries: z.number({ error: "Enter a number" }).int().min(0, "Min 0").max(5, "Max 5"),
    timeoutSeconds: z.number({ error: "Enter a number" }).int().min(30, "At least 30 seconds").max(3600, "At most 1 hour"),
    outputFormat: z.enum(["text", "json", "csv"]),
    scheduleEnabled: z.boolean(),
    scheduledAt: z.string(),
  })
  .superRefine((v, ctx) => {
    if (!v.scheduleEnabled) return;
    const when = new Date(v.scheduledAt);
    if (!v.scheduledAt || Number.isNaN(when.getTime())) {
      ctx.addIssue({ code: "custom", path: ["scheduledAt"], message: "Pick a date and time" });
    } else if (when.getTime() <= Date.now()) {
      ctx.addIssue({ code: "custom", path: ["scheduledAt"], message: "Scheduled time must be in the future" });
    }
    const keys = v.variables.map((x) => x.key.trim());
    keys.forEach((k, i) => {
      if (k && keys.indexOf(k) !== i) ctx.addIssue({ code: "custom", path: ["variables", i, "key"], message: "Duplicate key" });
    });
  });

type FormValues = z.infer<typeof schema>;

const EXAMPLES: { label: string; name: string; url: string; instructions: string; format: OutputFormat }[] = [
  {
    label: "Extract products",
    name: "Extract product details",
    url: "https://www.allbirds.com/collections/mens",
    instructions:
      "Open the collection page and paginate through every product. For each product, extract the name, price, available colorways, rating and product URL. Stop after {{max_pages}} pages.",
    format: "json",
  },
  {
    label: "Monitor pricing",
    name: "Monitor competitor pricing",
    url: "https://www.notion.com/pricing",
    instructions:
      "Capture every plan on the pricing page with its monthly and annual price, seat limits and AI add-on cost. Toggle annual billing to read both prices.",
    format: "json",
  },
  {
    label: "Collect contacts",
    name: "Extract contact information",
    url: "https://www.yelp.com/search?find_desc=dentist&find_loc=Austin",
    instructions:
      "Visit the website of each business in the results and extract phone number, email, street address and booking link. Skip sites that require a login.",
    format: "csv",
  },
  {
    label: "Fill a form",
    name: "Fill out registration form",
    url: "https://partners.northwind-saas.com/register",
    instructions:
      "Fill the partner registration form using {{company}} and {{contact_email}}. Stop and wait for human approval before clicking Submit.",
    format: "text",
  },
];

const FORMAT_OPTIONS: { value: OutputFormat; label: string; description: string; icon: typeof FileText }[] = [
  { value: "text", label: "Text", description: "Plain-language summary", icon: FileText },
  { value: "json", label: "JSON", description: "Structured objects", icon: Braces },
  { value: "csv", label: "CSV", description: "Rows for spreadsheets", icon: SheetIcon },
];

/** Formats a Date for a `datetime-local` input in local time. */
function toLocalInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* --------------------------------------------------------------- helpers */

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-5">{children}</CardContent>
    </Card>
  );
}

function AgentSummary({ agent }: { agent?: Agent }) {
  if (!agent) {
    return (
      <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        Select an agent to see the browser configuration and permissions this task will use.
      </div>
    );
  }
  const rows: { icon: typeof Globe; label: string; value: string }[] = [
    { icon: Globe, label: "Browser", value: `${agent.browser.browser[0].toUpperCase()}${agent.browser.browser.slice(1)} · ${agent.browser.headless ? "Headless" : "Headed"}` },
    { icon: Timer, label: "Page timeout", value: formatDuration(agent.browser.timeoutSeconds) },
    { icon: Sparkles, label: "Max navigation steps", value: String(agent.browser.maxNavigationSteps) },
    { icon: Camera, label: "Screenshots", value: agent.browser.captureScreenshots ? "Captured each step" : "Off" },
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <AgentAvatar icon={agent.icon} color={agent.color} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{agent.name}</div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ProviderLogo provider={agent.llm.provider} size="xs" />
            <span className="truncate">{modelName(agent.llm.provider, agent.llm.model)}</span>
          </div>
        </div>
        <AgentStatusBadge status={agent.status} />
      </div>
      {agent.status === "paused" && (
        <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/8 p-3 text-xs text-warning">
          <TriangleExclamationPoint className="mt-0.5 size-3.5 shrink-0" />
          This agent is paused. The task will stay queued until the agent is resumed.
        </div>
      )}
      <dl className="space-y-2 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-2 text-muted-foreground">
              <r.icon className="size-3.5" /> {r.label}
            </dt>
            <dd className="text-right">{r.value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" /> Allowed tools ({agent.tools.length})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {agent.tools.map((t) => (
            <span
              key={t}
              className={cn(
                "rounded-md bg-muted px-1.5 py-0.5 text-xs ring-1 ring-foreground/10 ring-inset",
                TOOL_MAP[t]?.risk === "high" && "bg-destructive/10 text-destructive ring-destructive/25",
              )}
            >
              {TOOL_MAP[t]?.name ?? t}
            </span>
          ))}
        </div>
      </div>
      <Button asChild variant="outline" size="sm" className="w-full">
        <Link href={`/dashboard/agents/${agent.id}`}>Review agent configuration</Link>
      </Button>
    </div>
  );
}

/* -------------------------------------------------------------------- view */

export function CreateTaskView({ defaultAgentId }: { defaultAgentId?: string }) {
  const router = useRouter();
  const { data: agents, isPending: agentsLoading } = useAgents();
  const createTask = useCreateTask();

  const defaults: FormValues = {
    name: "",
    instructions: "",
    targetUrl: "",
    agentId: defaultAgentId ?? "",
    variables: [],
    priority: "medium",
    maxRetries: 2,
    timeoutSeconds: 600,
    outputFormat: "json",
    scheduleEnabled: false,
    scheduledAt: "",
  };

  const {
    register,
    control,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults, mode: "onTouched" });
  const { fields, append, remove } = useFieldArray({ control, name: "variables" });

  const agentId = useWatch({ control, name: "agentId" });
  const scheduleEnabled = useWatch({ control, name: "scheduleEnabled" });
  const priority = useWatch({ control, name: "priority" });
  const outputFormat = useWatch({ control, name: "outputFormat" });
  const selectedAgent = agents?.find((a) => a.id === agentId);

  function applyExample(ex: (typeof EXAMPLES)[number]) {
    setValue("name", ex.name, { shouldValidate: true });
    setValue("instructions", ex.instructions, { shouldValidate: true });
    setValue("targetUrl", ex.url, { shouldValidate: true });
    setValue("outputFormat", ex.format);
  }

  async function onSubmit(values: FormValues) {
    const input: TaskInput = {
      name: values.name.trim(),
      instructions: values.instructions.trim(),
      targetUrl: values.targetUrl.trim(),
      agentId: values.agentId,
      variables: values.variables.filter((v) => v.key.trim()).map((v) => ({ key: v.key.trim(), value: v.value })),
      priority: values.priority,
      maxRetries: values.maxRetries,
      timeoutSeconds: values.timeoutSeconds,
      outputFormat: values.outputFormat,
      scheduledAt: values.scheduleEnabled ? new Date(values.scheduledAt).toISOString() : undefined,
    };
    const task = await createTask.mutateAsync(input).catch(() => null);
    if (!task) return;
    toast.success(values.scheduleEnabled ? "Task scheduled" : "Task queued", {
      description: `${task.name} will run with ${selectedAgent?.name ?? "the selected agent"}.`,
      action: { label: "View tasks", onClick: () => router.push("/dashboard/tasks") },
    });
    reset(defaults);
    router.push("/dashboard/tasks");
  }

  const busy = isSubmitting || createTask.isPending;

  return (
    <>
      <PageHeader
        title="Create task"
        description="Describe the job in plain language. The agent opens a browser, navigates the site and returns the result in your chosen format."
      />

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Section title="What should the agent do?" description="Be specific about pages, fields and when to stop.">
            <div className="space-y-2">
              <Label htmlFor="name">Task name</Label>
              <Input id="name" placeholder="e.g. Extract product details from catalog" aria-invalid={!!errors.name} {...register("name")} />
              <FieldError message={errors.name?.message} />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="instructions">Instructions</Label>
                <span className="text-xs text-muted-foreground">Natural language</span>
              </div>
              <Textarea
                id="instructions"
                rows={6}
                placeholder={"Open the pricing page, switch to annual billing, and capture each plan's name, price and seat limit.\nStop after the Enterprise plan."}
                aria-invalid={!!errors.instructions}
                {...register("instructions")}
              />
              <FieldError message={errors.instructions?.message} />
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="mr-1 text-xs text-muted-foreground">Start from an example:</span>
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => applyExample(ex)}
                    className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground"
                  >
                    <Sparkles className="size-3" /> {ex.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="targetUrl">Target URL</Label>
              <div className="relative">
                <Globe className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="targetUrl"
                  type="url"
                  inputMode="url"
                  placeholder="https://example.com/products"
                  className="pl-8 font-mono text-[13px]"
                  aria-invalid={!!errors.targetUrl}
                  {...register("targetUrl")}
                />
              </div>
              <FieldError message={errors.targetUrl?.message} />
            </div>
          </Section>

          <Section title="Agent" description="The agent's model, browser settings and tool permissions apply to this task.">
            <div className="space-y-2">
              <Label htmlFor="agent">Assigned agent</Label>
              {agentsLoading ? (
                <Skeleton className="h-8 w-full" />
              ) : (
                <Controller
                  control={control}
                  name="agentId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="agent" className="w-full" aria-invalid={!!errors.agentId} onBlur={field.onBlur}>
                        <SelectValue placeholder="Select an agent" />
                      </SelectTrigger>
                      <SelectContent>
                        {agents?.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            <AgentAvatar icon={a.icon} color={a.color} size="xs" />
                            <span className="truncate">{a.name}</span>
                            <span className="text-xs text-muted-foreground">
                              · {modelName(a.llm.provider, a.llm.model)}
                              {a.status === "paused" ? " · Paused" : ""}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
              <FieldError message={errors.agentId?.message} />
              {agents && agents.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  You don&apos;t have any agents yet.{" "}
                  <Link href="/dashboard/agents/new" className="text-primary hover:underline">
                    Create an agent
                  </Link>{" "}
                  first.
                </p>
              )}
              {selectedAgent?.status === "paused" && (
                <p className="flex items-center gap-1.5 text-xs text-warning">
                  <TriangleExclamationPoint className="size-3.5" /> This agent is paused — the task won&apos;t start until it&apos;s resumed.
                </p>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <Label>Input variables</Label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Reference them in instructions as <code className="font-mono text-primary">{"{{key}}"}</code>.
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => append({ key: "", value: "" })}>
                  <Plus /> Add variable
                </Button>
              </div>
              {fields.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">No variables. Add one to parameterize this task.</p>
              ) : (
                <div className="space-y-2">
                  {fields.map((f, i) => (
                    <div key={f.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-start gap-2">
                      <div className="space-y-1">
                        <Input placeholder="key" aria-label={`Variable ${i + 1} key`} className="font-mono text-[13px]" aria-invalid={!!errors.variables?.[i]?.key} {...register(`variables.${i}.key`)} />
                        <FieldError message={errors.variables?.[i]?.key?.message} />
                      </div>
                      <Input placeholder="value" aria-label={`Variable ${i + 1} value`} {...register(`variables.${i}.value`)} />
                      <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)} aria-label={`Remove variable ${i + 1}`}>
                        <X />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Section>

          <Section title="Execution" description="Control priority, retries, limits and the shape of the result.">
            <div className="space-y-2">
              <Label id="priority-label">Priority</Label>
              <div role="radiogroup" aria-labelledby="priority-label" className="inline-flex w-full rounded-lg border bg-muted/30 p-0.5 sm:w-auto">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={priority === p}
                    onClick={() => setValue("priority", p)}
                    className={cn(
                      "flex-1 rounded-md px-3 py-1 text-sm capitalize text-muted-foreground transition-colors hover:text-foreground sm:flex-none",
                      priority === p && "bg-background text-foreground shadow-sm ring-1 ring-foreground/10",
                      priority === p && p === "urgent" && "text-destructive",
                    )}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="maxRetries">Maximum retries</Label>
                <Input id="maxRetries" type="number" min={0} max={5} aria-invalid={!!errors.maxRetries} {...register("maxRetries", { valueAsNumber: true })} />
                <FieldError message={errors.maxRetries?.message} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="timeoutSeconds">Timeout (seconds)</Label>
                <Input id="timeoutSeconds" type="number" min={30} max={3600} step={30} aria-invalid={!!errors.timeoutSeconds} {...register("timeoutSeconds", { valueAsNumber: true })} />
                <FieldError message={errors.timeoutSeconds?.message} />
              </div>
            </div>

            <div className="space-y-2">
              <Label id="format-label">Expected output format</Label>
              <RadioGroup
                aria-labelledby="format-label"
                value={outputFormat}
                onValueChange={(v) => setValue("outputFormat", v as OutputFormat)}
                className="grid-cols-1 sm:grid-cols-3"
              >
                {FORMAT_OPTIONS.map((o) => (
                  <Label
                    key={o.value}
                    htmlFor={`format-${o.value}`}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal transition-colors hover:bg-muted/40",
                      outputFormat === o.value && "border-primary/60 bg-primary/5",
                    )}
                  >
                    <RadioGroupItem id={`format-${o.value}`} value={o.value} className="mt-0.5" />
                    <span className="space-y-0.5">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        <o.icon className="size-3.5 text-muted-foreground" /> {o.label}
                      </span>
                      <span className="block text-xs text-muted-foreground">{o.description}</span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            </div>

            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="scheduleEnabled" className="flex items-center gap-2">
                    <CalendarClock className="size-3.5 text-muted-foreground" /> Schedule for later
                  </Label>
                  <p className="text-xs text-muted-foreground">Leave off to queue the task immediately.</p>
                </div>
                <Controller
                  control={control}
                  name="scheduleEnabled"
                  render={({ field }) => <Switch id="scheduleEnabled" checked={field.value} onCheckedChange={field.onChange} />}
                />
              </div>
              {scheduleEnabled && (
                <div className="space-y-2">
                  <Label htmlFor="scheduledAt" className="sr-only">
                    Scheduled time
                  </Label>
                  <Input
                    id="scheduledAt"
                    type="datetime-local"
                    className="sm:w-64"
                    aria-invalid={!!errors.scheduledAt}
                    onFocus={(e) => {
                      e.currentTarget.min = toLocalInputValue(new Date());
                    }}
                    {...register("scheduledAt")}
                  />
                  <FieldError message={errors.scheduledAt?.message} />
                </div>
              )}
            </div>
          </Section>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => router.push("/dashboard/tasks")} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <LoaderCircle className="animate-spin" />}
              {scheduleEnabled ? "Schedule task" : "Create task"}
            </Button>
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Runs with this agent&apos;s setup</CardTitle>
              <CardDescription className="text-xs">
                Tasks inherit the selected agent&apos;s browser configuration and tool permissions. Change them on the agent, not per task.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AgentSummary agent={selectedAgent} />
            </CardContent>
          </Card>
          <div className="flex gap-2 rounded-xl border bg-muted/20 p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
            <p>
              Each run gets an isolated browser session you can watch live from <span className="text-foreground">Browser Sessions</span>, pause, or take
              over at any time.
            </p>
          </div>
        </aside>
      </form>
    </>
  );
}

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Bot, Check, Cpu, LoaderCircle, MonitorPlay, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormProvider, useForm, type FieldErrors } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCreateAgent, useUpdateAgent } from "@/hooks/api/use-agents";
import { useCredentials } from "@/hooks/api/use-credentials";
import { cn } from "@/lib/utils";
import type { Agent } from "@/types";
import { agentSchema, agentToValues, defaultAgentValues, STEP_FIELDS, valuesToInput, type AgentFormValues } from "./agent-schema";
import { BasicStep, BrowserStep, LlmStep, ReviewStep, ToolsStep } from "./builder-steps";

const STEPS = [
  { title: "Basic information", short: "Basics", description: "Name, look & instructions", icon: Bot },
  { title: "LLM configuration", short: "LLM", description: "Provider, model & key", icon: Sparkles },
  { title: "Browser", short: "Browser", description: "Playwright launch options", icon: MonitorPlay },
  { title: "Tools & permissions", short: "Tools", description: "What the agent may do", icon: ShieldCheck },
  { title: "Review & create", short: "Review", description: "Confirm configuration", icon: Cpu },
] as const;

/** Which step owns the first field that failed validation. */
function stepForErrors(errors: FieldErrors<AgentFormValues>): number {
  for (let i = 0; i < STEP_FIELDS.length; i++) {
    if ((STEP_FIELDS[i] as readonly string[]).some((f) => f in errors)) return i;
  }
  return STEPS.length - 1;
}

interface AgentBuilderProps {
  mode: "create" | "edit";
  agent?: Agent;
}

export function AgentBuilder({ mode, agent }: AgentBuilderProps) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [maxReached, setMaxReached] = useState(mode === "edit" ? STEPS.length - 1 : 0);
  const [direction, setDirection] = useState(1);
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const { data: credentials } = useCredentials();

  const form = useForm<AgentFormValues>({
    resolver: zodResolver(agentSchema),
    defaultValues: agent ? agentToValues(agent) : defaultAgentValues(),
    mode: "onTouched",
  });
  const { getValues, setValue, trigger, handleSubmit, reset, formState } = form;

  // Preselect a connected key for the default provider on a fresh agent.
  useEffect(() => {
    if (mode !== "create" || !credentials || getValues("llm.credentialId")) return;
    const provider = getValues("llm.provider");
    const preferred = credentials.find((c) => c.provider === provider && c.status === "connected");
    if (preferred) setValue("llm.credentialId", preferred.id);
  }, [credentials, mode, getValues, setValue]);

  function goTo(next: number) {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setMaxReached((m) => Math.max(m, next));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function next() {
    const fields = STEP_FIELDS[step] as unknown as Parameters<typeof trigger>[0];
    const ok = fields && (fields as string[]).length ? await trigger(fields, { shouldFocus: true }) : true;
    if (ok) goTo(step + 1);
  }

  async function onValid(values: AgentFormValues) {
    try {
      await save(values);
    } catch {
      // The mutation hook already surfaces the error as a toast.
    }
  }

  async function save(values: AgentFormValues) {
    const input = valuesToInput(values);
    if (mode === "edit" && agent) {
      await updateAgent.mutateAsync({ id: agent.id, input });
      toast.success("Agent updated", { description: `${input.name} will use the new configuration on its next run.` });
      router.push(`/dashboard/agents/${agent.id}`);
      return;
    }
    const created = await createAgent.mutateAsync(input);
    toast.success("Agent created", { description: `${created.name} is ready. Assign it a task to get started.` });
    // Activity keeps this page mounted after navigation; start fresh next time.
    reset(defaultAgentValues());
    setStep(0);
    setMaxReached(0);
    router.push(`/dashboard/agents/${created.id}`);
  }

  function onInvalid(errors: FieldErrors<AgentFormValues>) {
    toast.error("Some fields need attention", { description: "Review the highlighted fields before saving." });
    goTo(stepForErrors(errors));
  }

  const submitting = createAgent.isPending || updateAgent.isPending;
  const isLast = step === STEPS.length - 1;
  const progress = ((step + 1) / STEPS.length) * 100;

  return (
    <FormProvider {...form}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (isLast) void handleSubmit(onValid, onInvalid)(e);
          else void next();
        }}
        className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10"
        noValidate
      >
        {/* Stepper */}
        <nav aria-label="Builder steps" className="lg:sticky lg:top-20 lg:self-start">
          {/* Mobile / tablet: compact progress */}
          <div className="lg:hidden">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium">
                Step {step + 1} of {STEPS.length} · {STEPS[step].title}
              </span>
              <span className="text-muted-foreground tabular-nums">{Math.round(progress)}%</span>
            </div>
            <div className="flex gap-1">
              {STEPS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  aria-label={`Go to ${s.title}`}
                  disabled={i > maxReached}
                  onClick={() => goTo(i)}
                  className={cn("h-1.5 flex-1 rounded-full bg-muted transition-colors disabled:cursor-not-allowed", i <= step && "bg-primary", i > step && i <= maxReached && "bg-primary/40")}
                />
              ))}
            </div>
          </div>

          {/* Desktop: vertical stepper */}
          <ol className="relative hidden space-y-1 lg:block">
            {STEPS.map((s, i) => {
              const done = i < step || (i <= maxReached && i !== step && mode === "edit");
              const active = i === step;
              const reachable = i <= maxReached;
              return (
                <li key={s.title} className="relative">
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className={cn("absolute top-9 left-[19px] h-[calc(100%-20px)] w-px", i < step ? "bg-primary/60" : "bg-border")} />
                  )}
                  <button
                    type="button"
                    disabled={!reachable}
                    onClick={() => goTo(i)}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-lg p-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      reachable && !active && "hover:bg-muted/60",
                      !reachable && "cursor-not-allowed opacity-50",
                      active && "bg-muted/60",
                    )}
                  >
                    <span
                      className={cn(
                        "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-[11px] font-medium tabular-nums",
                        active && "border-primary bg-primary text-primary-foreground",
                        done && !active && "border-primary/60 bg-primary/15 text-primary",
                      )}
                    >
                      {done && !active ? <Check className="size-3.5" /> : i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className={cn("block text-sm", active ? "font-medium" : "text-muted-foreground")}>{s.title}</span>
                      <span className="block text-xs text-muted-foreground/80">{s.description}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Step content */}
        <div className="min-w-0 space-y-4">
          <Card className="overflow-visible p-0">
            <div className="p-5 sm:p-6">
              <AnimatePresence mode="wait" initial={false} custom={direction}>
                <motion.div
                  key={step}
                  custom={direction}
                  initial={{ opacity: 0, x: direction * 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: direction * -16 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                >
                  {step === 0 && <BasicStep />}
                  {step === 1 && <LlmStep />}
                  {step === 2 && <BrowserStep />}
                  {step === 3 && <ToolsStep />}
                  {step === 4 && <ReviewStep onEdit={goTo} />}
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="flex items-center justify-between gap-3 border-t bg-muted/30 px-5 py-3 sm:px-6">
              {step === 0 ? (
                <Button type="button" variant="ghost" asChild>
                  <Link href={mode === "edit" && agent ? `/dashboard/agents/${agent.id}` : "/dashboard/agents"}>Cancel</Link>
                </Button>
              ) : (
                <Button type="button" variant="ghost" onClick={() => goTo(step - 1)}>
                  <ArrowLeft /> Back
                </Button>
              )}
              <div className="flex items-center gap-2">
                {mode === "edit" && !isLast && (
                  <Button type="button" variant="outline" disabled={submitting} onClick={() => void handleSubmit(onValid, onInvalid)()}>
                    Save changes
                  </Button>
                )}
                <Button type="submit" disabled={submitting} size="lg" className="min-w-32">
                  {submitting ? (
                    <>
                      <LoaderCircle className="animate-spin" /> Saving…
                    </>
                  ) : isLast ? (
                    <>
                      <Check /> {mode === "edit" ? "Save changes" : "Create agent"}
                    </>
                  ) : (
                    <>
                      Continue <ArrowRight />
                    </>
                  )}
                </Button>
              </div>
            </div>
          </Card>
          {formState.isDirty && mode === "edit" && <p className="text-right text-xs text-muted-foreground">You have unsaved changes.</p>}
        </div>
      </form>
    </FormProvider>
  );
}

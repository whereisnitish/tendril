"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCreateWorkflow } from "@/hooks/api/use-workflows";
import type { Agent } from "@/types";

const schema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(80),
  description: z.string().trim().max(240, "Keep it under 240 characters"),
  steps: z
    .array(
      z.object({
        agentId: z.string().min(1),
        instructions: z
          .string()
          .trim()
          .min(5, "Tell this agent what to do")
          .max(20_000),
      }),
    )
    .min(1, "Add at least one step"),
});
type FormValues = z.infer<typeof schema>;

const EMPTY: FormValues = { name: "", description: "", steps: [] };

export function CreateWorkflowDialog({
  open,
  onOpenChange,
  agents,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: Agent[];
}) {
  const create = useCreateWorkflow();
  const [picker, setPicker] = useState<string>("");
  const { register, control, handleSubmit, reset, formState } =
    useForm<FormValues>({
      resolver: zodResolver(schema),
      defaultValues: EMPTY,
    });
  const { fields, append, remove, move } = useFieldArray({
    control,
    name: "steps",
  });

  useEffect(() => {
    if (!open) reset(EMPTY);
  }, [open, reset]);

  const close = () => {
    setPicker("");
    onOpenChange(false);
  };

  async function onSubmit(values: FormValues) {
    try {
      const wf = await create.mutateAsync({
        name: values.name,
        description: values.description,
        steps: values.steps.map((s, i) => ({
          id: `step_${i}_${s.agentId}`,
          agentId: s.agentId,
          label: s.instructions,
        })),
      });
      toast.success("Workflow created", {
        description: `Run ${wf.name} from the list when you're ready.`,
      });
      close();
    } catch {
      // handled by hook
    }
  }

  const stepsError =
    formState.errors.steps?.message ?? formState.errors.steps?.root?.message;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) =>
        !create.isPending && (o ? onOpenChange(true) : close())
      }
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create workflow</DialogTitle>
          <DialogDescription>
            Chain steps: each agent gets the previous step&apos;s result as
            input. Steps run one after another.
          </DialogDescription>
        </DialogHeader>
        <form
          id="workflow-form"
          onSubmit={handleSubmit(onSubmit)}
          className="space-y-4"
          noValidate
        >
          <div className="space-y-1.5">
            <Label htmlFor="wf-name">Name</Label>
            <Input
              id="wf-name"
              placeholder="e.g. Lead Enrichment Pipeline"
              aria-invalid={!!formState.errors.name}
              {...register("name")}
            />
            {formState.errors.name && (
              <p className="text-xs text-destructive">
                {formState.errors.name.message}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wf-desc">Description</Label>
            <Textarea
              id="wf-desc"
              rows={2}
              placeholder="What does this workflow accomplish?"
              {...register("description")}
            />
            {formState.errors.description && (
              <p className="text-xs text-destructive">
                {formState.errors.description.message}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>Agent steps</Label>
            {fields.length > 0 && (
              <ol className="space-y-1.5">
                {fields.map((field, i) => {
                  const agent = agents.find((a) => a.id === field.agentId);
                  return (
                    <li
                      key={field.id}
                      className="space-y-1.5 rounded-lg border bg-muted/20 px-2 py-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-5 text-center text-xs text-muted-foreground tabular-nums">
                          {i + 1}
                        </span>
                        {agent && (
                          <AgentAvatar
                            icon={agent.icon}
                            color={agent.color}
                            size="xs"
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {agent?.name ?? field.agentId}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={i === 0}
                          onClick={() => move(i, i - 1)}
                          aria-label="Move up"
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={i === fields.length - 1}
                          onClick={() => move(i, i + 1)}
                          aria-label="Move down"
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => remove(i)}
                          aria-label="Remove step"
                        >
                          <X />
                        </Button>
                      </div>
                      <Textarea
                        rows={2}
                        aria-label={`Step ${i + 1} instructions`}
                        placeholder={
                          i === 0
                            ? "e.g. Find the 10 newest posts on news.ycombinator.com with their links"
                            : "e.g. Open each link from the previous step and summarise it in one line"
                        }
                        className="min-h-0 resize-none bg-background/60 text-sm"
                        aria-invalid={
                          !!formState.errors.steps?.[i]?.instructions
                        }
                        {...register(`steps.${i}.instructions` as const)}
                      />
                      {formState.errors.steps?.[i]?.instructions && (
                        <p className="text-xs text-destructive">
                          {formState.errors.steps[i]?.instructions?.message}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="flex gap-2">
              <Select value={picker} onValueChange={setPicker}>
                <SelectTrigger className="flex-1" aria-label="Agent to add">
                  <SelectValue placeholder="Select an agent…" />
                </SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <AgentAvatar icon={a.icon} color={a.color} size="xs" />
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                disabled={!picker}
                onClick={() => {
                  append({ agentId: picker, instructions: "" });
                  setPicker("");
                }}
              >
                <Plus /> Add step
              </Button>
            </div>
            {stepsError && (
              <p className="text-xs text-destructive">{stepsError}</p>
            )}
          </div>
        </form>
        <DialogFooter>
          <Button
            variant="outline"
            type="button"
            onClick={close}
            disabled={create.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="workflow-form"
            disabled={create.isPending}
          >
            {create.isPending && <LoaderCircle className="animate-spin" />}
            Create workflow
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { sessionQueryKey, useAuth } from "@/components/auth/auth-provider";
import { api } from "@/lib/api";
import { useUiStore } from "@/stores/ui-store";
import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { ErrorState } from "@/components/shared/states";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSettings, useUpdateSettings } from "@/hooks/api/use-account";
import { providerList } from "@/lib/catalog";
import type { WorkspaceSettings } from "@/types";
import { FieldRow, SectionSkeleton, SettingsSection } from "./settings-section";

const TIMEZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const schema = z.object({
  workspaceName: z.string().trim().min(1, "Enter a name").max(120, "Keep it under 120 characters"),
  workspaceSlug: z
    .string()
    .trim()
    .min(2, "Slug must be at least 2 characters")
    .max(48, "Keep it under 48 characters")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens"),
  timezone: z.string().min(1),
  defaultProvider: z.string(),
});
type FormValues = z.infer<typeof schema>;

function toValues(s: WorkspaceSettings): FormValues {
  return {
    workspaceName: s.workspaceName,
    workspaceSlug: s.workspaceSlug,
    timezone: s.timezone,
    defaultProvider: s.defaultProvider ?? "",
  };
}

export function GeneralSettings() {
  const { data, isPending, isError, refetch } = useSettings();
  if (isPending) return <SectionSkeleton rows={5} />;
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;
  return (
    <>
      <WorkspaceForm settings={data} />
      <DangerZone workspaceName={data.workspaceName} />
    </>
  );
}

function WorkspaceForm({ settings }: { settings: WorkspaceSettings }) {
  const update = useUpdateSettings();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toValues(settings) });
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = form;

  // Keep the form in sync when settings change elsewhere (e.g. another tab saved).
  useEffect(() => {
    if (!form.formState.isDirty) reset(toValues(settings));
  }, [settings, reset, form.formState.isDirty]);


  const onSubmit = handleSubmit((values) => {
    update.mutate({ ...values, defaultProvider: values.defaultProvider || null }, {
      onSuccess: (saved) => {
        reset(toValues(saved));
        toast.success("Workspace settings saved");
      },
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        title="Workspace"
        description="Basic details shared by everyone in this workspace."
        footer={
          <>
            <Button type="button" variant="ghost" disabled={!isDirty || update.isPending} onClick={() => reset(toValues(settings))}>
              Discard
            </Button>
            <Button type="submit" disabled={!isDirty || update.isPending}>
              {update.isPending && <LoaderCircle className="animate-spin" />}
              Save changes
            </Button>
          </>
        }
      >
        <div className="divide-y">
          <FieldRow label="Workspace name" hint="Shown in the sidebar and the workspace switcher." htmlFor="workspaceName" error={errors.workspaceName?.message}>
            <Input id="workspaceName" aria-invalid={!!errors.workspaceName} {...register("workspaceName")} />
          </FieldRow>
          <FieldRow label="Workspace slug" hint="A short unique identifier: lowercase letters, numbers and hyphens." htmlFor="workspaceSlug" error={errors.workspaceSlug?.message}>
            <Input id="workspaceSlug" aria-invalid={!!errors.workspaceSlug} className="font-mono" {...register("workspaceSlug")} />
          </FieldRow>
          <FieldRow label="Timezone" hint="The workspace's local time zone." htmlFor="timezone">
            <Controller
              control={control}
              name="timezone"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="timezone" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEZONES.map((tz) => (
                      <SelectItem key={tz} value={tz}>
                        {tz.replace(/_/g, " ")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FieldRow>
          <FieldRow label="Default LLM provider" hint="Pre-selected in the agent builder." htmlFor="defaultProvider">
            <Controller
              control={control}
              name="defaultProvider"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="defaultProvider" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {providerList().map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <ProviderLogo provider={p.id} size="xs" />
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FieldRow>
        </div>
      </SettingsSection>
    </form>
  );
}

function DangerZone({ workspaceName }: { workspaceName: string }) {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const matches = confirmText.trim() === workspaceName;
  const { session, workspaceId, role } = useAuth();
  const setWorkspaceId = useUiStore((s) => s.setWorkspaceId);
  const qc = useQueryClient();
  const others = (session?.workspaces ?? []).filter((w) => w.id !== workspaceId);
  const del = useMutation({
    mutationFn: () => api.account.deleteWorkspace(workspaceId!),
    onSuccess: async () => {
      setWorkspaceId(others[0]?.id ?? "");
      await qc.invalidateQueries({ queryKey: sessionQueryKey });
      toast.success(`${workspaceName} was deleted`, { description: others[0] ? `Switched to ${others[0].name}.` : undefined });
      setOpen(false);
      setConfirmText("");
    },
    onError: (err) => toast.error(err.message),
  });
  const blocked = role !== "owner" ? "Only an owner can delete this workspace." : others.length === 0 ? "This is your only workspace, so it can't be deleted." : null;

  return (
    <SettingsSection title="Danger zone" description="Irreversible actions for this workspace." danger>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">Delete workspace</p>
          <p className="text-xs text-muted-foreground">{blocked ?? "Permanently remove all agents, tasks, chats, API keys and run history."}</p>
        </div>
        <Button variant="destructive" onClick={() => setOpen(true)} disabled={!!blocked}>
          Delete workspace
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setConfirmText("");
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {workspaceName}?</DialogTitle>
            <DialogDescription>
              This can&apos;t be undone. Everything in the workspace is deleted, including its encrypted API keys. Stop any running tasks first.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="confirm-delete" className="text-sm font-normal text-muted-foreground">
              Type <span className="font-mono font-medium text-foreground">{workspaceName}</span> to confirm
            </Label>
            <Input id="confirm-delete" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!matches || del.isPending}
              onClick={() => del.mutate()}
            >
              {del.isPending && <LoaderCircle className="animate-spin" />}
              Delete workspace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

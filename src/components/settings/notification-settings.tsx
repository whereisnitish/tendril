"use client";

import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useMe, useSettings, useUpdateProfile, useUpdateSettings } from "@/hooks/api/use-account";
import type { WorkspaceSettings } from "@/types";
import { SectionSkeleton, SettingsSection } from "./settings-section";

type Prefs = WorkspaceSettings["notifications"];

const OPTIONS: { key: keyof Prefs; title: string; description: string }[] = [
  {
    key: "approvalRequests",
    title: "Approval requests",
    description:
      "When an agent is waiting for approval or help. Shown in the bell, and emailed to whoever started the run if it's still waiting after a minute.",
  },
  {
    key: "taskFailures",
    title: "Failed runs",
    description: "Shown in the bell for 7 days, and emailed to whoever started the run.",
  },
  {
    key: "weeklyDigest",
    title: "Weekly digest",
    description: "A Monday email to owners and admins: runs, failures, busiest agents and token usage for the week.",
  },
];

export function NotificationSettings() {
  const { data, isPending, isError, refetch } = useSettings();
  const { data: me } = useMe();
  if (isPending) return <SectionSkeleton rows={4} />;
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;
  const canManage = me ? me.role === "owner" || me.role === "admin" : false;
  return (
    <>
      <PersonalEmailToggle />
      <WorkspaceNotificationForm saved={data.notifications} canManage={canManage} />
    </>
  );
}

function PersonalEmailToggle() {
  const { data: me } = useMe();
  const update = useUpdateProfile();
  if (!me) return <SectionSkeleton rows={1} />;
  return (
    <SettingsSection title="Your emails" description={`Notification emails go to ${me.email}.`}>
      <div className="flex items-start justify-between gap-6">
        <label htmlFor="ntf-personal" className="min-w-0 cursor-pointer space-y-0.5">
          <span className="block text-sm font-medium">Email me</span>
          <span className="block text-xs text-muted-foreground">
            Turn off to stop all notification emails to you in every workspace. Account emails (like password resets) are always sent.
          </span>
        </label>
        <Switch
          id="ntf-personal"
          checked={me.emailNotifications}
          disabled={update.isPending}
          onCheckedChange={(v) =>
            update.mutate({ emailNotifications: v }, { onSuccess: () => toast.success(v ? "Notification emails are on" : "Notification emails are off") })
          }
        />
      </div>
    </SettingsSection>
  );
}

function WorkspaceNotificationForm({ saved, canManage }: { saved: Prefs; canManage: boolean }) {
  const update = useUpdateSettings();
  const [draft, setDraft] = useState<Prefs>(saved);
  const dirty = OPTIONS.some((o) => draft[o.key] !== saved[o.key]);

  const save = () =>
    update.mutate(
      { notifications: draft },
      {
        onSuccess: (s) => {
          setDraft(s.notifications);
          toast.success("Notification settings saved");
        },
      },
    );

  return (
    <SettingsSection
      title="Workspace notifications"
      description={
        canManage ? "What this workspace notifies people about, in the app and by email." : "What this workspace notifies people about. Only owners and admins can change these."
      }
      footer={
        canManage && (
          <>
            <Button variant="ghost" disabled={!dirty || update.isPending} onClick={() => setDraft(saved)}>
              Discard
            </Button>
            <Button disabled={!dirty || update.isPending} onClick={save}>
              {update.isPending && <LoaderCircle className="animate-spin" />}
              Save
            </Button>
          </>
        )
      }
    >
      <ul className="divide-y">
        {OPTIONS.map((o) => (
          <li key={o.key} className="flex items-start justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <label htmlFor={`ntf-${o.key}`} className="min-w-0 cursor-pointer space-y-0.5">
              <span className="block text-sm font-medium">{o.title}</span>
              <span className="block text-xs text-muted-foreground">{o.description}</span>
            </label>
            <Switch
              id={`ntf-${o.key}`}
              checked={draft[o.key]}
              disabled={!canManage}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, [o.key]: v }))}
            />
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

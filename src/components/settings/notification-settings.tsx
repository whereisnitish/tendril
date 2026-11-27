"use client";

import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useSettings, useUpdateSettings } from "@/hooks/api/use-account";
import type { WorkspaceSettings } from "@/types";
import { SectionSkeleton, SettingsSection } from "./settings-section";

type Prefs = WorkspaceSettings["notifications"];

// Shown in the notification bell. (Email delivery isn't available yet.)
const OPTIONS: { key: keyof Prefs; title: string; description: string }[] = [
  { key: "taskFailures", title: "Task failures", description: "Show failed runs from the last 7 days in the notification bell." },
  { key: "approvalRequests", title: "Approval requests", description: "Show runs waiting for your approval or help in the notification bell." },
];

export function NotificationSettings() {
  const { data, isPending, isError, refetch } = useSettings();
  if (isPending) return <SectionSkeleton rows={4} />;
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;
  return <NotificationForm saved={data.notifications} />;
}

function NotificationForm({ saved }: { saved: Prefs }) {
  const update = useUpdateSettings();
  const [draft, setDraft] = useState<Prefs>(saved);
  const dirty = OPTIONS.some((o) => draft[o.key] !== saved[o.key]);

  const save = () =>
    update.mutate({ notifications: draft }, { onSuccess: (s) => { setDraft(s.notifications); toast.success("Notification preferences saved"); } });

  return (
    <SettingsSection
      title="Notifications"
      description="Choose what this workspace notifies you about."
      footer={
        <>
          <Button variant="ghost" disabled={!dirty || update.isPending} onClick={() => setDraft(saved)}>
            Discard
          </Button>
          <Button disabled={!dirty || update.isPending} onClick={save}>
            {update.isPending && <LoaderCircle className="animate-spin" />}
            Save preferences
          </Button>
        </>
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
              onCheckedChange={(v) => setDraft((d) => ({ ...d, [o.key]: v }))}
            />
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

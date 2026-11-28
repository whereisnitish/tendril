"use client";

import { LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PasswordChecklist, PasswordInput } from "@/components/auth/form-parts";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useChangePassword, useMe, useSettings, useUpdateSettings } from "@/hooks/api/use-account";
import { passwordIsValid } from "@/lib/auth/constants";
import type { WorkspaceSettings } from "@/types";
import { ConnectedAccountsSection, TwoFactorSection } from "./account-security";
import { FieldRow, SectionSkeleton, SettingsSection } from "./settings-section";

type Security = WorkspaceSettings["security"];

// Same rule the backend applies (app/schemas/settings.py).
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function parseDomains(text: string): { domains: string[]; error: string | null } {
  const domains = text
    .split(/[\n,]/)
    .map((l) => l.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, ""))
    .filter(Boolean);
  const bad = domains.find((d) => !DOMAIN.test(d));
  if (bad) return { domains, error: `“${bad}” isn't a valid domain (e.g. example.com)` };
  if (domains.length > 100) return { domains, error: "At most 100 domains" };
  return { domains: [...new Set(domains)], error: null };
}

const TOGGLES: { key: "requireApprovalForSensitiveActions" | "allowJsExecution"; title: string; description: string; warning?: string }[] = [
  {
    key: "requireApprovalForSensitiveActions",
    title: "Ask before sensitive actions",
    description: "Agents pause for a person's approval before purchases, form submissions, deletions and messages.",
  },
  {
    key: "allowJsExecution",
    title: "Allow the JavaScript tool",
    description: "Lets agents that have the “Execute JavaScript” permission run scripts inside pages.",
    warning: "Scripts can read page data and act as the signed-in user. Only enable for trusted agents and sites.",
  },
];

export function SecuritySettings() {
  const { data, isPending, isError, refetch } = useSettings();
  if (isPending) return <SectionSkeleton rows={4} />;
  if (isError || !data) return <ErrorState onRetry={() => void refetch()} />;
  return (
    <>
      <AgentSafetyForm saved={data.security} />
      <PasswordForm />
      <TwoFactorSection />
      <ConnectedAccountsSection />
    </>
  );
}

function AgentSafetyForm({ saved }: { saved: Security }) {
  const update = useUpdateSettings();
  const [draft, setDraft] = useState(saved);
  const [domainsText, setDomainsText] = useState(saved.allowedDomains.join("\n"));
  const parsed = useMemo(() => parseDomains(domainsText), [domainsText]);
  const dirty =
    draft.requireApprovalForSensitiveActions !== saved.requireApprovalForSensitiveActions ||
    draft.allowJsExecution !== saved.allowJsExecution ||
    parsed.domains.join("\n") !== saved.allowedDomains.join("\n");

  const save = () => {
    if (parsed.error) {
      toast.error(parsed.error);
      return;
    }
    update.mutate(
      { security: { requireApprovalForSensitiveActions: draft.requireApprovalForSensitiveActions, allowJsExecution: draft.allowJsExecution, allowedDomains: parsed.domains } },
      {
        onSuccess: (s) => {
          setDraft(s.security);
          setDomainsText(s.security.allowedDomains.join("\n"));
          toast.success("Security settings saved");
        },
      },
    );
  };

  return (
    <SettingsSection
      title="Agent safety"
      description="Workspace-wide rules every agent follows. They're enforced by the server on every run."
      footer={
        <>
          <Button
            variant="ghost"
            disabled={!dirty || update.isPending}
            onClick={() => {
              setDraft(saved);
              setDomainsText(saved.allowedDomains.join("\n"));
            }}
          >
            Discard
          </Button>
          <Button disabled={!dirty || update.isPending} onClick={save}>
            {update.isPending && <LoaderCircle className="animate-spin" />}
            Save
          </Button>
        </>
      }
    >
      <div className="divide-y">
        {TOGGLES.map((t) => (
          <div key={t.key} className="py-3 first:pt-0">
            <div className="flex items-start justify-between gap-6">
              <label htmlFor={`sec-${t.key}`} className="min-w-0 cursor-pointer space-y-0.5">
                <span className="block text-sm font-medium">{t.title}</span>
                <span className="block text-xs text-muted-foreground">{t.description}</span>
              </label>
              <Switch id={`sec-${t.key}`} checked={draft[t.key]} onCheckedChange={(v) => setDraft((d) => ({ ...d, [t.key]: v }))} />
            </div>
            {t.warning && draft[t.key] && (
              <div className="mt-3 flex gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-warning">
                <TriangleExclamationPoint className="mt-0.5 size-3.5 shrink-0" />
                {t.warning}
              </div>
            )}
          </div>
        ))}
        <div className="pt-3">
          <FieldRow
            label="Allowed websites"
            hint="One domain per line. Agents can only open these sites (and their subdomains). Leave empty to allow any public site."
            htmlFor="allowed-domains"
            error={domainsText ? (parsed.error ?? undefined) : undefined}
          >
            <Textarea
              id="allowed-domains"
              rows={4}
              placeholder={"example.com\nshop.example.org"}
              className="font-mono text-xs"
              aria-invalid={!!parsed.error}
              value={domainsText}
              onChange={(e) => setDomainsText(e.target.value)}
            />
          </FieldRow>
        </div>
      </div>
    </SettingsSection>
  );
}

function PasswordForm() {
  const change = useChangePassword();
  const { data: me } = useMe();
  // Accounts created through single sign-on can set a first password (no current one).
  const settingFirst = me?.hasPassword === false;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && confirm !== next;
  const canSave = (settingFirst || current.length > 0) && passwordIsValid(next) && confirm === next && !change.isPending;

  const save = () =>
    change.mutate(
      settingFirst ? { newPassword: next } : { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setConfirm("");
          toast.success(settingFirst ? "Password set" : "Password changed", {
            description: settingFirst ? "You can now also sign in with your email and password." : "You've been signed out on your other devices.",
          });
        },
        onError: (err) => toast.error(err.message),
      },
    );

  return (
    <SettingsSection
      title="Password"
      description={
        settingFirst
          ? "You sign in with single sign-on. Set a password to also sign in with your email."
          : "Changing your password signs you out everywhere else."
      }
      footer={
        <Button disabled={!canSave} onClick={save}>
          {change.isPending && <LoaderCircle className="animate-spin" />}
          {settingFirst ? "Set password" : "Change password"}
        </Button>
      }
    >
      <form
        className="divide-y"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) save();
        }}
      >
        {!settingFirst && (
          <FieldRow label="Current password" htmlFor="pw-current">
            <PasswordInput id="pw-current" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </FieldRow>
        )}
        <FieldRow label="New password" htmlFor="pw-new" hint={<PasswordChecklist value={next} />}>
          <PasswordInput id="pw-new" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </FieldRow>
        <FieldRow label="Confirm new password" htmlFor="pw-confirm" error={mismatch ? "The passwords don't match" : undefined}>
          <PasswordInput id="pw-confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={mismatch} />
        </FieldRow>
      </form>
    </SettingsSection>
  );
}

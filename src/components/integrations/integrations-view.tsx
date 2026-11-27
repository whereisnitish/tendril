"use client";

import { ArrowUpRight, FileSpreadsheet, MessageSquare, Plus, Settings2, Webhook } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { ErrorState } from "@/components/shared/states";
import { CredentialStatusBadge, StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useCredentials, useIntegrations } from "@/hooks/api/use-credentials";
import { providerInfo } from "@/lib/catalog";
import { timeAgo } from "@/lib/format";
import type { StatusMeta } from "@/lib/status";
import type { Credential, Integration, LLMProviderId } from "@/types";
import { CredentialActions } from "./credential-actions";
import { CredentialDialog } from "./credential-dialog";

const INTEGRATION_STATUS: Record<Integration["status"], StatusMeta> = {
  connected: { label: "Connected", tone: "success" },
  not_connected: { label: "Not connected", tone: "neutral" },
  error: { label: "Needs attention", tone: "danger" },
};

const COMING_SOON = [
  { name: "Slack", description: "Get run results, failures and approval requests in a channel.", icon: MessageSquare },
  { name: "Webhooks", description: "POST execution events and outputs to your own endpoint.", icon: Webhook },
  { name: "Google Sheets", description: "Append extracted rows directly to a spreadsheet.", icon: FileSpreadsheet },
];

function IntegrationCard({
  integration,
  onConnect,
  onConfigure,
}: {
  integration: Integration;
  onConnect: () => void;
  onConfigure: () => void;
}) {
  const { provider, status, credentialCount } = integration;
  return (
    <Card className="gap-4 px-5 py-5">
      <div className="flex items-start justify-between gap-3">
        <ProviderLogo provider={provider.id} size="lg" />
        <StatusBadge meta={INTEGRATION_STATUS[status]} />
      </div>
      <div className="space-y-1">
        <h3 className="font-medium">{provider.name}</h3>
        <p className="text-sm text-muted-foreground">{provider.description}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {provider.models.slice(0, 3).map((m) => (
          <span key={m.id} className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground ring-1 ring-foreground/5">
            {m.name}
          </span>
        ))}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-4">
        <span className="text-xs text-muted-foreground">
          {credentialCount === 0 ? "No keys" : `${credentialCount} key${credentialCount === 1 ? "" : "s"}`}
          {!provider.requiresApiKey && " · local"}
        </span>
        {status === "not_connected" ? (
          <Button size="sm" onClick={onConnect}>
            <Plus /> Connect
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={onConfigure}>
            <Settings2 /> Configure
          </Button>
        )}
      </div>
    </Card>
  );
}

function ProviderSheet({
  provider,
  credentials,
  onOpenChange,
  onAdd,
  onEdit,
}: {
  provider: LLMProviderId | null;
  credentials: Credential[];
  onOpenChange: (open: boolean) => void;
  onAdd: (p: LLMProviderId) => void;
  onEdit: (c: Credential) => void;
}) {
  const meta = provider ? providerInfo(provider) : null;
  const mine = credentials.filter((c) => c.provider === provider);
  return (
    <Sheet open={provider !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md">
        {meta && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-3">
                <ProviderLogo provider={meta.id} size="md" />
                <div>
                  <SheetTitle>{meta.name}</SheetTitle>
                  <SheetDescription>Manage credentials for this provider.</SheetDescription>
                </div>
              </div>
            </SheetHeader>
            <div className="flex-1 space-y-2 overflow-y-auto px-4">
              {mine.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No credentials for {meta.name} yet.</p>}
              {mine.map((c) => (
                <div key={c.id} className="flex items-center gap-3 rounded-lg border px-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{c.name}</span>
                      <CredentialStatusBadge status={c.status} />
                    </div>
                    <code className="block truncate font-mono text-xs text-muted-foreground">{c.maskedKey}</code>
                    <div className="text-[11px] text-muted-foreground">Last used {c.lastUsedAt ? timeAgo(c.lastUsedAt) : "never"}</div>
                  </div>
                  <CredentialActions credential={c} onEdit={onEdit} />
                </div>
              ))}
              <a
                href={meta.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 pt-2 text-xs text-muted-foreground hover:text-foreground"
              >
                Open {meta.name} console <ArrowUpRight className="size-3" />
              </a>
            </div>
            <SheetFooter>
              <Button onClick={() => onAdd(meta.id)}>
                <Plus /> Add another key
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function IntegrationsView() {
  const { data: integrations, isPending, isError, refetch } = useIntegrations();
  const { data: credentials = [] } = useCredentials();
  const [dialog, setDialog] = useState<{ open: boolean; provider: LLMProviderId; credential: Credential | null }>({
    open: false,
    provider: "openai",
    credential: null,
  });
  const [configuring, setConfiguring] = useState<LLMProviderId | null>(null);

  const openAdd = (provider: LLMProviderId) => setDialog({ open: true, provider, credential: null });
  const openEdit = (credential: Credential) => setDialog({ open: true, provider: credential.provider, credential });

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Connect the LLM providers your agents think with. Bring your own keys; usage is billed by each provider."
      />

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">LLM Providers</h2>
        {isError ? (
          <ErrorState onRetry={() => void refetch()} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {isPending || !integrations
              ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-60 rounded-xl" />)
              : integrations.map((i) => (
                  <IntegrationCard
                    key={i.provider.id}
                    integration={i}
                    onConnect={() => openAdd(i.provider.id)}
                    onConfigure={() => setConfiguring(i.provider.id)}
                  />
                ))}
          </div>
        )}
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Coming soon</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {COMING_SOON.map(({ name, description, icon: Icon }) => (
            <div key={name} className="flex items-start gap-3 rounded-xl border border-dashed px-5 py-4 opacity-80">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-foreground/10">
                <Icon className="size-4 text-muted-foreground" />
              </span>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {name}
                  <span className="rounded bg-muted px-1.5 py-px text-[10px] font-medium tracking-wide text-muted-foreground uppercase">Soon</span>
                </div>
                <p className="text-xs text-muted-foreground">{description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <ProviderSheet
        provider={configuring}
        credentials={credentials}
        onOpenChange={(open) => !open && setConfiguring(null)}
        onAdd={openAdd}
        onEdit={openEdit}
      />
      <CredentialDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        defaultProvider={dialog.provider}
        credential={dialog.credential}
      />
    </>
  );
}

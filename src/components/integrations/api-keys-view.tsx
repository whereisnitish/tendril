"use client";

import { KeyRound, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { ProviderLogo } from "@/components/shared/provider-logo";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { CredentialStatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAgents } from "@/hooks/api/use-agents";
import { useCredentials } from "@/hooks/api/use-credentials";
import { providerInfo } from "@/lib/catalog";
import { formatDate, timeAgo } from "@/lib/format";
import type { Credential } from "@/types";
import { CredentialActions } from "./credential-actions";
import { CredentialDialog } from "./credential-dialog";

export function ApiKeysView() {
  const { data: credentials, isPending, isError, refetch } = useCredentials();
  const { data: agents = [] } = useAgents();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Credential | null>(null);

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (c: Credential) => {
    setEditing(c);
    setDialogOpen(true);
  };
  const usage = (id: string) => agents.filter((a) => a.llm.credentialId === id).length;

  return (
    <>
      <PageHeader
        title="API Keys"
        description="Bring your own LLM provider keys. Agents use these credentials to reason while they operate the browser."
        actions={
          <Button onClick={openCreate}>
            <Plus /> Add API key
          </Button>
        }
      />

      <div className="mb-6 flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
        <Lock className="mt-0.5 size-4 shrink-0 text-primary" />
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Keys are write-only.</span> The backend encrypts secrets at rest and only ever
          returns a masked preview to the browser.
        </p>
      </div>

      {isError ? (
        <ErrorState onRetry={() => void refetch()} />
      ) : isPending ? (
        <Card className="gap-0 py-0">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b px-4 py-4 last:border-0">
              <Skeleton className="size-6" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="ml-auto h-4 w-24" />
            </div>
          ))}
        </Card>
      ) : !credentials?.length ? (
        <EmptyState
          icon={KeyRound}
          title="No API keys yet"
          description="Add an OpenAI, Anthropic, Gemini, OpenRouter or Ollama credential to start running agents."
          action={
            <Button onClick={openCreate}>
              <Plus /> Add API key
            </Button>
          }
        />
      ) : (
        <>
          {/* Desktop / tablet table */}
          <Card className="hidden gap-0 py-0 md:flex">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Provider</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden lg:table-cell">Used by</TableHead>
                  <TableHead className="hidden lg:table-cell">Created</TableHead>
                  <TableHead>Last used</TableHead>
                  <TableHead className="w-12 pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {credentials.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4">
                      <span className="flex items-center gap-2">
                        <ProviderLogo provider={c.provider} />
                        <span className="text-sm">{providerInfo(c.provider).name}</span>
                      </span>
                    </TableCell>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{c.maskedKey}</code>
                    </TableCell>
                    <TableCell>
                      <CredentialStatusBadge status={c.status} />
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">
                      {usage(c.id)} agent{usage(c.id) === 1 ? "" : "s"}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">{formatDate(c.createdAt)}</TableCell>
                    <TableCell className="text-muted-foreground">{c.lastUsedAt ? timeAgo(c.lastUsedAt) : "Never"}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <CredentialActions credential={c} onEdit={openEdit} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {credentials.map((c) => (
              <Card key={c.id} className="gap-3 px-4">
                <div className="flex items-start gap-3">
                  <ProviderLogo provider={c.provider} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{c.name}</div>
                    <div className="text-xs text-muted-foreground">{providerInfo(c.provider).name}</div>
                  </div>
                  <CredentialActions credential={c} onEdit={openEdit} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{c.maskedKey}</code>
                  <CredentialStatusBadge status={c.status} />
                </div>
                <div className="text-xs text-muted-foreground">
                  Last used {c.lastUsedAt ? timeAgo(c.lastUsedAt) : "never"} · {usage(c.id)} agents
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      <CredentialDialog open={dialogOpen} onOpenChange={setDialogOpen} credential={editing} />
    </>
  );
}

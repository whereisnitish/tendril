"use client";

import { KeyRound, LoaderCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { FormAlert } from "@/components/auth/form-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCreateAgentWithKey, useCredentials, useProviders } from "@/hooks/backend/use-chat";
import type { BackendAgent } from "@/lib/backend/types";

const NEW_KEY = "__new__";

/**
 * Create a working agent in one step: pick a provider and model, paste an API
 * key (or reuse a saved one). The key is sent once, encrypted by the backend,
 * tested against the provider, and never shown again.
 */
export function AgentSetupDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (agent: BackendAgent) => void }) {
  const providers = useProviders();
  const credentials = useCredentials();
  const create = useCreateAgentWithKey();

  const [name, setName] = useState("Web assistant");
  const [description, setDescription] = useState("");
  // `null` = use the default (first provider / first tool-capable model / first saved key / provider's URL).
  const [providerChoice, setProviderChoice] = useState<string | null>(null);
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [keyChoiceState, setKeyChoice] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [baseUrlChoice, setBaseUrl] = useState<string | null>(null);

  const providerId = providerChoice ?? providers.data?.[0]?.id ?? "";
  const provider = providers.data?.find((p) => p.id === providerId);
  const savedKeys = useMemo(() => (credentials.data ?? []).filter((c) => c.provider === providerId), [credentials.data, providerId]);
  const toolModels = provider?.models.filter((m) => m.supportsTools) ?? [];
  const model = modelChoice ?? toolModels[0]?.id ?? "";
  const keyChoice = keyChoiceState ?? savedKeys[0]?.id ?? NEW_KEY;
  const baseUrl = baseUrlChoice ?? provider?.defaultBaseUrl ?? "";

  const setProviderId = (id: string) => {
    setProviderChoice(id);
    setModelChoice(null);
    setKeyChoice(null);
    setBaseUrl(null);
  };
  const setModel = (m: string) => setModelChoice(m);

  const usingNewKey = keyChoice === NEW_KEY;
  const needsKey = usingNewKey && (provider?.requiresApiKey ?? true);
  const canSubmit = name.trim() && provider && model.trim() && (!needsKey || apiKey.trim().length >= 8) && !create.isPending;

  const submit = () => {
    if (!provider || !canSubmit) return;
    create.mutate(
      {
        name: name.trim(),
        description: description.trim(),
        provider: provider.id,
        model: model.trim(),
        credentialId: usingNewKey ? undefined : keyChoice,
        apiKey: usingNewKey ? apiKey.trim() : undefined,
        baseUrl: usingNewKey && provider.supportsBaseUrl ? baseUrl.trim() : undefined,
      },
      {
        onSuccess: (agent) => {
          setApiKey("");
          onCreated(agent);
          onOpenChange(false);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) create.reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>An agent is an AI model with its own browser. You bring the model&apos;s API key.</DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {create.error && <FormAlert>{create.error.message}</FormAlert>}

          <div className="space-y-1.5">
            <Label htmlFor="agent-name">Name</Label>
            <Input id="agent-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agent-desc">
              What it&apos;s for <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="agent-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Research products and compare prices"
              className="min-h-0 resize-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Provider</Label>
              <Select value={providerId} onValueChange={setProviderId} disabled={providers.isPending}>
                <SelectTrigger className="h-9 w-full" aria-label="Provider">
                  <SelectValue placeholder={providers.isPending ? "Loading…" : "Choose"} />
                </SelectTrigger>
                <SelectContent>
                  {providers.data?.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Model</Label>
              {toolModels.length > 0 ? (
                <Select value={model} onValueChange={setModel}>
                  <SelectTrigger className="h-9 w-full" aria-label="Model">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {toolModels.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="model name" className="h-9" aria-label="Model" />
              )}
            </div>
          </div>

          {savedKeys.length > 0 && (
            <div className="space-y-1.5">
              <Label>API key</Label>
              <Select value={keyChoice} onValueChange={setKeyChoice}>
                <SelectTrigger className="h-9 w-full" aria-label="API key">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {savedKeys.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} <span className="font-mono text-xs text-muted-foreground">{c.maskedKey}</span>
                    </SelectItem>
                  ))}
                  <SelectItem value={NEW_KEY}>Add a new key…</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {usingNewKey && provider?.requiresApiKey && (
            <div className="space-y-1.5">
              {savedKeys.length === 0 && <Label htmlFor="agent-key">{provider.name} API key</Label>}
              <div className="relative">
                <KeyRound className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="agent-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={provider.keyPrefix ? `${provider.keyPrefix}…` : "Paste your key"}
                  className="h-9 pl-8 font-mono"
                />
              </div>
              <p className="text-xs text-muted-foreground">Encrypted at rest and never shown again. We test it with the provider before saving.</p>
            </div>
          )}

          {usingNewKey && provider?.supportsBaseUrl && (
            <div className="space-y-1.5">
              <Label htmlFor="agent-base">Server URL</Label>
              <Input id="agent-base" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={provider.defaultBaseUrl ?? "http://…"} className="h-9 font-mono" />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {create.isPending && <LoaderCircle className="animate-spin" />}
              {create.isPending ? "Checking key…" : "Create agent"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

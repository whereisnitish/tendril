"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ProviderLogo } from "@/components/shared/provider-logo";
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
import { useCreateCredential, useUpdateCredential } from "@/hooks/api/use-credentials";
import { providerList, providerInfo } from "@/lib/catalog";
import type { Credential, LLMProviderId } from "@/types";

const DEFAULT_OLLAMA_URL = "http://localhost:11434";

const schema = z
  .object({
    provider: z.string().min(1),
    name: z.string().trim().min(2, "Give this key a name (min 2 characters)").max(60, "Keep it under 60 characters"),
    apiKey: z.string().trim(),
    baseUrl: z.string().trim(),
    /** In edit mode, only validate the secret when the user chose to rotate it. */
    requireSecret: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (!v.requireSecret) return;
    if (v.provider === "ollama") {
      if (!/^https?:\/\/[^\s]+$/.test(v.baseUrl)) {
        ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "Enter a valid URL, e.g. http://localhost:11434" });
      }
    } else if (v.apiKey.length < 8) {
      ctx.addIssue({ code: "custom", path: ["apiKey"], message: "Paste the full API key" });
    }
  });

type FormValues = z.infer<typeof schema>;

interface CredentialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Provider to preselect when adding a new key. */
  defaultProvider?: LLMProviderId;
  /** When set, the dialog edits this credential (rename / rotate). */
  credential?: Credential | null;
}

function emptyValues(provider: LLMProviderId, credential?: Credential | null): FormValues {
  return {
    provider: credential?.provider ?? provider,
    name: credential?.name ?? "",
    apiKey: "",
    baseUrl: credential?.provider === "ollama" ? (credential.baseUrl ?? DEFAULT_OLLAMA_URL) : DEFAULT_OLLAMA_URL,
    requireSecret: !credential,
  };
}

/**
 * Add or edit an LLM provider credential. Secrets are write-only: they are
 * never prefilled, and only the backend-derived masked preview is shown later.
 */
export function CredentialDialog({ open, onOpenChange, defaultProvider = "openai", credential }: CredentialDialogProps) {
  const isEdit = Boolean(credential);
  const create = useCreateCredential();
  const update = useUpdateCredential();
  const [showSecret, setShowSecret] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: emptyValues(defaultProvider, credential),
  });
  const { register, control, handleSubmit, reset, formState, setValue } = form;
  const provider = useWatch({ control, name: "provider" });
  const requireSecret = useWatch({ control, name: "requireSecret" });
  const meta = providerInfo(provider);
  const isOllama = provider === "ollama";

  // Reset whenever the dialog (re)opens for a different target, and clear on close.
  useEffect(() => {
    if (open) reset(emptyValues(defaultProvider, credential));
  }, [open, defaultProvider, credential, reset]);

  const pending = create.isPending || update.isPending;

  const close = () => {
    setShowSecret(false);
    onOpenChange(false);
  };

  async function onSubmit(values: FormValues) {
    try {
      await save(values);
    } catch {
      // Error toast is raised by the mutation hook; keep the dialog open.
    }
  }

  async function save(values: FormValues) {
    if (isEdit && credential) {
      const rotating = values.requireSecret;
      const result = await update.mutateAsync({
        id: credential.id,
        input: {
          name: values.name,
          ...(rotating ? (isOllama ? { baseUrl: values.baseUrl } : { apiKey: values.apiKey }) : {}),
        },
      });
      toast.success(rotating ? "Credential rotated" : "Credential updated", {
        description: rotating ? `${result.name} now uses ${result.maskedKey}` : result.name,
      });
    } else {
      const result = await create.mutateAsync({
        provider: values.provider,
        name: values.name,
        ...(values.provider === "ollama" ? { baseUrl: values.baseUrl } : { apiKey: values.apiKey }),
      });
      if (result.status === "connected") {
        toast.success(`${providerInfo(result.provider).name} connected`, { description: `${result.name} · ${result.maskedKey}` });
      } else {
        toast.warning("Saved, but the key was rejected", { description: "Check the key and rotate it from API Keys." });
      }
    }
    reset(emptyValues(defaultProvider));
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit credential" : "Add API key"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Rename this credential or rotate its secret. The current secret is never shown."
              : "Connect your own LLM provider. Agents use this key for every run."}
          </DialogDescription>
        </DialogHeader>

        <form id="credential-form" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="cred-provider">Provider</Label>
            <Controller
              control={control}
              name="provider"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={isEdit}>
                  <SelectTrigger id="cred-provider" className="w-full">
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
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cred-name">Friendly name</Label>
            <Input id="cred-name" placeholder="e.g. Production key" aria-invalid={!!formState.errors.name} {...register("name")} />
            {formState.errors.name && <p className="text-xs text-destructive">{formState.errors.name.message}</p>}
          </div>

          {isEdit && !requireSecret && (
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">Current {isOllama ? "endpoint" : "key"}</div>
                <div className="truncate font-mono text-sm">{credential?.maskedKey}</div>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setValue("requireSecret", true)}>
                Rotate {isOllama ? "URL" : "key"}
              </Button>
            </div>
          )}

          {requireSecret &&
            (isOllama ? (
              <div className="space-y-1.5">
                <Label htmlFor="cred-url">Ollama base URL</Label>
                <Input id="cred-url" placeholder={DEFAULT_OLLAMA_URL} aria-invalid={!!formState.errors.baseUrl} {...register("baseUrl")} />
                {formState.errors.baseUrl ? (
                  <p className="text-xs text-destructive">{formState.errors.baseUrl.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Ollama runs locally and doesn&apos;t need an API key.</p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="cred-key">{isEdit ? "New API key" : "API key"}</Label>
                <div className="relative">
                  <Input
                    id="cred-key"
                    type={showSecret ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={`${meta.keyPrefix ?? ""}…`}
                    className="pr-9 font-mono"
                    aria-invalid={!!formState.errors.apiKey}
                    {...register("apiKey")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((s) => !s)}
                    aria-label={showSecret ? "Hide key" : "Show key"}
                    className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {showSecret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>
                {formState.errors.apiKey ? (
                  <p className="text-xs text-destructive">{formState.errors.apiKey.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {meta.name} keys usually start with <code className="font-mono">{meta.keyPrefix}</code>. Find yours in the provider console.
                  </p>
                )}
              </div>
            ))}

          <div className="flex gap-2.5 rounded-lg border border-success/20 bg-success/5 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
            <p>
              Your key is sent once, encrypted at rest by the backend, tested with the provider, and never shown again. Only a
              masked preview comes back.
            </p>
          </div>
        </form>

        <DialogFooter>
          <Button variant="outline" type="button" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="credential-form" disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" />}
            {isEdit ? "Save changes" : "Save & verify"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

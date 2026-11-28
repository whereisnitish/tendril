"use client";

import { Check, Copy, Download, KeyRound, LoaderCircle, ShieldCheck, ShieldOff, Unlink } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/auth/form-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useConnectedAccounts,
  useMe,
  useMfaDisable,
  useMfaEnable,
  useMfaRegenerateCodes,
  useMfaSetup,
  useMfaStatus,
  useUnlinkAccount,
} from "@/hooks/api/use-account";
import { useAppQuery } from "@/hooks/api/use-app-query";
import { authClient } from "@/lib/auth/client";
import { formatDate } from "@/lib/format";
import { SettingsSection } from "./settings-section";

const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Try again.");

/** 6-digit code, or a recovery code when `allowRecovery`. */
function CodeInput({
  id,
  value,
  onChange,
  allowRecovery = false,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  allowRecovery?: boolean;
}) {
  return (
    <Input
      id={id}
      value={value}
      onChange={(e) => onChange(allowRecovery ? e.target.value.slice(0, 32) : e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
      inputMode={allowRecovery ? "text" : "numeric"}
      autoComplete="one-time-code"
      spellCheck={false}
      placeholder={allowRecovery ? "123456 or xxxxx-xxxxx" : "123456"}
      className="h-9 font-mono"
    />
  );
}

const codeReady = (code: string, allowRecovery = false) =>
  /^\d{6}$/.test(code) || (allowRecovery && code.replace(/[\s-]/g, "").length >= 10);

// ----------------------------------------------------------------- recovery codes

function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");
  return (
    <div className="space-y-3">
      <ol className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border bg-muted/40 p-4 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([`Tendril recovery codes\nEach code works once.\n\n${text}\n`], { type: "text/plain" }));
            const a = Object.assign(document.createElement("a"), { href: url, download: "tendril-recovery-codes.txt" });
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          <Download /> Download
        </Button>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- turn on

function EnableDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const setup = useMfaSetup();
  const enable = useMfaEnable();
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A fresh secret each time the dialog opens.
  const { mutate: startSetup, reset: resetSetup } = setup;
  useEffect(() => {
    if (!open) return;
    startSetup(undefined, {
      onSuccess: (s) => void QRCode.toDataURL(s.otpauthUri, { margin: 1, width: 200 }).then(setQr),
      onError: (e) => setError(message(e)),
    });
    return () => {
      resetSetup();
      setQr(null);
      setCode("");
      setCodes(null);
      setError(null);
    };
  }, [open, startSetup, resetSetup]);

  const secret = setup.data?.secret ?? "";
  const confirm = () => {
    setError(null);
    enable.mutate(code, {
      onSuccess: (c) => setCodes(c),
      onError: (e) => {
        setError(message(e));
        setCode("");
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (codes && !o ? onOpenChange(false) : onOpenChange(o))}>
      <DialogContent className="sm:max-w-md">
        {codes ? (
          <>
            <DialogHeader>
              <DialogTitle>Save your recovery codes</DialogTitle>
              <DialogDescription>
                If you lose your phone, each of these codes lets you sign in once. Keep them somewhere safe, like a password manager. They won&apos;t be shown again.
              </DialogDescription>
            </DialogHeader>
            <RecoveryCodes codes={codes} />
            <DialogFooter>
              <Button
                onClick={() => {
                  onOpenChange(false);
                  toast.success("Two-factor authentication is on");
                }}
              >
                I&apos;ve saved them
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Set up two-factor authentication</DialogTitle>
              <DialogDescription>
                Scan the QR code with an authenticator app (Google Authenticator, 1Password, Authy, Microsoft Authenticator…), then enter the 6-digit code it shows.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, not a remote image
                <img src={qr} alt="QR code for your authenticator app" width={200} height={200} className="rounded-lg bg-white p-1" />
              ) : (
                <Skeleton className="size-[200px]" />
              )}
              {secret && (
                <div className="text-center text-xs text-muted-foreground">
                  Can&apos;t scan? Enter this key:
                  <code className="mt-1 block rounded bg-muted px-2 py-1 font-mono text-[13px] tracking-wider text-foreground select-all">
                    {secret.match(/.{1,4}/g)?.join(" ")}
                  </code>
                </div>
              )}
            </div>
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (codeReady(code) && !enable.isPending) confirm();
              }}
            >
              <Label htmlFor="mfa-enable-code">Code from the app</Label>
              <CodeInput id="mfa-enable-code" value={code} onChange={setCode} />
              {error && <p className="text-xs text-destructive">{error}</p>}
              <DialogFooter className="pt-2">
                <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!codeReady(code) || enable.isPending || !secret}>
                  {enable.isPending && <LoaderCircle className="animate-spin" />}
                  Turn on
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------------- new codes / turn off

function NewCodesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const regenerate = useMfaRegenerateCodes();
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setCode("");
      setCodes(null);
      regenerate.reset();
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{codes ? "Your new recovery codes" : "Get new recovery codes"}</DialogTitle>
          <DialogDescription>
            {codes ? "Your old codes no longer work. Save these somewhere safe; they won't be shown again." : "Your current recovery codes will stop working. Enter a code from your authenticator app to continue."}
          </DialogDescription>
        </DialogHeader>
        {codes ? (
          <>
            <RecoveryCodes codes={codes} />
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (codeReady(code)) regenerate.mutate(code, { onSuccess: setCodes, onError: () => setCode("") });
            }}
          >
            <Label htmlFor="mfa-regen-code">Code from the app</Label>
            <CodeInput id="mfa-regen-code" value={code} onChange={setCode} />
            {regenerate.isError && <p className="text-xs text-destructive">{message(regenerate.error)}</p>}
            <DialogFooter className="pt-2">
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!codeReady(code) || regenerate.isPending}>
                {regenerate.isPending && <LoaderCircle className="animate-spin" />}
                Get new codes
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DisableDialog({ open, onOpenChange, hasPassword }: { open: boolean; onOpenChange: (open: boolean) => void; hasPassword: boolean }) {
  const disable = useMfaDisable();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setPassword("");
      setCode("");
      disable.reset();
    }
  };
  const ready = codeReady(code, true) && (!hasPassword || password.length > 0);
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Turn off two-factor authentication?</DialogTitle>
          <DialogDescription>Signing in will only need your {hasPassword ? "password" : "single sign-on account"}. Your recovery codes will be deleted.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            disable.mutate(
              { password: hasPassword ? password : undefined, code: code.trim() },
              {
                onSuccess: () => {
                  close(false);
                  toast.success("Two-factor authentication is off");
                },
                onError: () => setCode(""),
              },
            );
          }}
        >
          {hasPassword && (
            <div className="space-y-1.5">
              <Label htmlFor="mfa-off-password">Password</Label>
              <PasswordInput id="mfa-off-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="mfa-off-code">Authenticator or recovery code</Label>
            <CodeInput id="mfa-off-code" value={code} onChange={setCode} allowRecovery />
          </div>
          {disable.isError && <p className="text-xs text-destructive">{message(disable.error)}</p>}
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={!ready || disable.isPending}>
              {disable.isPending && <LoaderCircle className="animate-spin" />}
              Turn off
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------------- sections

export function TwoFactorSection() {
  const { data: status, isPending } = useMfaStatus();
  const { data: me } = useMe();
  const [dialog, setDialog] = useState<"enable" | "codes" | "disable" | null>(null);
  const enabled = !!status?.enabled;

  return (
    <SettingsSection
      title="Two-factor authentication"
      description="Ask for a code from your phone when you sign in, so a stolen password isn't enough."
      action={
        status && (
          <Badge variant={enabled ? "default" : "secondary"} className="gap-1">
            {enabled ? <ShieldCheck className="size-3" /> : <ShieldOff className="size-3" />}
            {enabled ? "On" : "Off"}
          </Badge>
        )
      }
      footer={
        isPending ? undefined : enabled ? (
          <>
            <Button variant="ghost" onClick={() => setDialog("disable")}>
              Turn off
            </Button>
            <Button variant="outline" onClick={() => setDialog("codes")}>
              <KeyRound /> New recovery codes
            </Button>
          </>
        ) : (
          <Button onClick={() => setDialog("enable")}>
            <ShieldCheck /> Turn on
          </Button>
        )
      }
    >
      {isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : enabled ? (
        <div className="space-y-1 text-sm">
          <p>
            Authenticator app{status?.enabledAt ? <span className="text-muted-foreground"> · on since {formatDate(status.enabledAt)}</span> : null}
          </p>
          <p className={status && status.recoveryCodesRemaining <= 2 ? "text-warning" : "text-muted-foreground"}>
            {status?.recoveryCodesRemaining ?? 0} of 10 recovery codes left
            {status && status.recoveryCodesRemaining <= 2 ? ". Get new ones before you run out." : "."}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          You&apos;ll need an authenticator app on your phone. Single sign-on (Google, GitHub…) also asks for the code once this is on.
        </p>
      )}
      <EnableDialog open={dialog === "enable"} onOpenChange={(o) => setDialog(o ? "enable" : null)} />
      <NewCodesDialog open={dialog === "codes"} onOpenChange={(o) => setDialog(o ? "codes" : null)} />
      <DisableDialog open={dialog === "disable"} onOpenChange={(o) => setDialog(o ? "disable" : null)} hasPassword={me?.hasPassword ?? true} />
    </SettingsSection>
  );
}

export function ConnectedAccountsSection() {
  const { data: accounts, isPending } = useConnectedAccounts();
  const { data: providers = [] } = useAppQuery({ queryKey: ["auth", "sso-providers"], queryFn: () => authClient.ssoProviders(), staleTime: 5 * 60_000 });
  const { data: me } = useMe();
  const unlink = useUnlinkAccount();

  // Nothing to show when SSO isn't set up on this server and nothing is linked.
  if (!isPending && (accounts?.length ?? 0) === 0 && providers.length === 0) return null;

  return (
    <SettingsSection title="Connected accounts" description="Sign-in methods linked to your account through single sign-on.">
      {isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : accounts && accounts.length > 0 ? (
        <ul className="divide-y">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium">{a.providerName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {a.email ?? "No email shared"}
                  {a.lastUsedAt ? ` · last used ${formatDate(a.lastUsedAt)}` : ""}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={unlink.isPending}
                onClick={() =>
                  unlink.mutate(a.id, {
                    onSuccess: () => toast.success(`${a.providerName} disconnected`),
                    onError: (e) => toast.error(message(e)),
                  })
                }
              >
                <Unlink /> Disconnect
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          None yet. To connect one, sign out and choose {providers.map((p) => p.name).join(" or ")} on the sign-in page, using {me?.email ?? "your email"}.
        </p>
      )}
    </SettingsSection>
  );
}

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, LoaderCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthRequestError, authClient } from "@/lib/auth/client";
import { safeNextPath } from "@/lib/auth/constants";
import { AuthHeader, Field, FormAlert, PasswordInput } from "./form-parts";
import { SsoButtons, ssoErrorMessage } from "./sso-buttons";

const schema = z.object({
  email: z.string().trim().min(1, "Enter your email address").pipe(z.email("Enter a valid email address")),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

export function LoginForm() {
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  // `?mfa=1`: single sign-on succeeded and the account has two-factor authentication.
  const [mfaFor, setMfaFor] = useState<string | null>(params.get("mfa") === "1" ? "" : null);

  if (mfaFor !== null) return <CodeStep email={mfaFor} next={next} onRestart={() => setMfaFor(null)} />;
  return <PasswordStep next={next} onMfaRequired={setMfaFor} />;
}

function PasswordStep({ next, onMfaRequired }: { next: string; onMfaRequired: (email: string) => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const ssoError = params.get("sso_error");
  const [formError, setFormError] = useState<string | null>(ssoError ? ssoErrorMessage(ssoError) : null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await authClient.login(values);
      if ("mfaRequired" in res) {
        onMfaRequired(res.email);
        return;
      }
      router.replace(next);
      router.refresh();
    } catch (err) {
      if (err instanceof AuthRequestError) {
        for (const [field, message] of Object.entries(err.fields)) {
          if (field === "email" || field === "password") setError(field, { message });
        }
        setFormError(Object.keys(err.fields).length ? null : err.message);
      } else {
        setFormError("Something went wrong. Try again.");
      }
    }
  });

  return (
    <>
      <AuthHeader title="Sign in to Tendril" description="Welcome back. Enter your details to continue." />
      <SsoButtons next={next} />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {params.get("reset") === "1" && !formError && <FormAlert tone="success">Your password was updated. Sign in with the new one.</FormAlert>}
        {formError && <FormAlert>{formError}</FormAlert>}

        <Field label="Email" error={errors.email?.message}>
          {(a) => <Input {...a} {...register("email")} type="email" autoComplete="email" inputMode="email" autoFocus className="h-9" placeholder="you@company.com" />}
        </Field>

        <Field
          label="Password"
          error={errors.password?.message}
          action={
            <Link href="/forgot-password" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Forgot password?
            </Link>
          }
        >
          {(a) => <PasswordInput {...a} {...register("password")} autoComplete="current-password" />}
        </Field>

        <Button type="submit" className="h-9 w-full" disabled={isSubmitting}>
          {isSubmitting && <LoaderCircle className="animate-spin" />}
          {isSubmitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to Tendril?{" "}
        <Link href={next === "/dashboard" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`} className="font-medium text-foreground underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}

/** Second step: a 6-digit code from the authenticator app, or a recovery code. */
function CodeStep({ email, next, onRestart }: { email: string; next: string; onRestart: () => void }) {
  const router = useRouter();
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);

  const valid = useRecovery ? code.replace(/[\s-]/g, "").length >= 10 : /^\d{6}$/.test(code.replace(/\s/g, ""));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await authClient.loginMfa(code.trim());
      router.replace(next);
      router.refresh();
    } catch (err) {
      setBusy(false);
      setCode("");
      if (err instanceof AuthRequestError) {
        setError(err.message);
        // The attempt is over (expired, used up, or too many wrong codes): sign in again.
        setExpired(["mfa_expired", "invalid_token", "token_expired", "mfa_too_many_attempts"].includes(err.code));
      } else {
        setError("Something went wrong. Try again.");
      }
    }
  };

  const restart = () => {
    // Drop `?mfa=1` etc. so the password step starts clean.
    router.replace(next === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
    onRestart();
  };

  return (
    <>
      <div className="mb-5 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <ShieldCheck className="size-5" />
      </div>
      <AuthHeader
        title="Two-factor authentication"
        description={
          useRecovery
            ? "Enter one of the recovery codes you saved when you turned on two-factor authentication. Each works once."
            : `Enter the 6-digit code from your authenticator app${email ? ` for ${email}` : ""}.`
        }
      />
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && (
          <FormAlert>
            {error}
            {expired && (
              <>
                {" "}
                <button type="button" onClick={restart} className="font-medium underline underline-offset-4">
                  Sign in again
                </button>
              </>
            )}
          </FormAlert>
        )}
        <Field label={useRecovery ? "Recovery code" : "Authentication code"}>
          {(a) =>
            useRecovery ? (
              <Input
                {...a}
                key="recovery"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                className="h-9 font-mono"
                placeholder="xxxxx-xxxxx"
                maxLength={32}
              />
            ) : (
              <Input
                {...a}
                key="totp"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                className="h-11 text-center font-mono text-lg tracking-[0.5em]"
                placeholder="000000"
              />
            )
          }
        </Field>
        <Button type="submit" className="h-9 w-full" disabled={!valid || busy || expired}>
          {busy && <LoaderCircle className="animate-spin" />}
          {busy ? "Checking…" : "Verify"}
        </Button>
      </form>
      <div className="mt-6 flex items-center justify-between text-sm">
        <button type="button" onClick={restart} className="inline-flex items-center gap-1 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          <ArrowLeft className="size-3.5" /> Back
        </button>
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setCode("");
            setError(null);
          }}
          className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {useRecovery ? "Use your authenticator app" : "Use a recovery code"}
        </button>
      </div>
    </>
  );
}

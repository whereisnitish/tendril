"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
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

const schema = z.object({
  email: z.string().trim().min(1, "Enter your email address").pipe(z.email("Enter a valid email address")),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await authClient.login(values);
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
      <AuthHeader title="Sign in to Agentline" description="Welcome back. Enter your details to continue." />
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
        New to Agentline?{" "}
        <Link href={next === "/dashboard" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`} className="font-medium text-foreground underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}

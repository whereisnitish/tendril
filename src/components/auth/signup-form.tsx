"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthRequestError, authClient } from "@/lib/auth/client";
import { passwordIsValid, safeNextPath } from "@/lib/auth/constants";
import { AuthHeader, Field, FormAlert, PasswordChecklist, PasswordInput } from "./form-parts";
import { SsoButtons } from "./sso-buttons";

const schema = z.object({
  fullName: z.string().trim().min(1, "Enter your name").max(120, "Keep it under 120 characters"),
  email: z.string().trim().min(1, "Enter your email address").pipe(z.email("Enter a valid email address")),
  workspaceName: z.string().trim().max(120, "Keep it under 120 characters"),
  password: z.string().refine(passwordIsValid, "Choose a password that meets every requirement below"),
});
type Values = z.infer<typeof schema>;
type FieldName = keyof Values;

export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const [formError, setFormError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { fullName: "", email: "", workspaceName: "", password: "" },
  });
  const password = useWatch({ control, name: "password" });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setEmailTaken(false);
    try {
      await authClient.register({
        fullName: values.fullName,
        email: values.email,
        password: values.password,
        workspaceName: values.workspaceName || undefined,
      });
      router.replace(next);
      router.refresh();
    } catch (err) {
      if (!(err instanceof AuthRequestError)) {
        setFormError("Something went wrong. Try again.");
        return;
      }
      if (err.code === "email_taken") {
        setEmailTaken(true);
        setError("email", { message: "An account with this email already exists." });
        return;
      }
      const known: FieldName[] = ["fullName", "email", "workspaceName", "password"];
      let mapped = false;
      for (const [field, message] of Object.entries(err.fields)) {
        if ((known as string[]).includes(field)) {
          setError(field as FieldName, { message });
          mapped = true;
        }
      }
      if (!mapped) setFormError(err.message);
    }
  });

  return (
    <>
      <AuthHeader title="Create your account" description="Start automating the web with your own AI agents." />
      <SsoButtons next={next} />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <FormAlert>{formError}</FormAlert>}

        <Field label="Full name" error={errors.fullName?.message}>
          {(a) => <Input {...a} {...register("fullName")} autoComplete="name" autoFocus className="h-9" placeholder="Ada Lovelace" />}
        </Field>

        <Field label="Email" error={errors.email?.message}>
          {(a) => <Input {...a} {...register("email")} type="email" autoComplete="email" inputMode="email" className="h-9" placeholder="you@company.com" />}
        </Field>
        {emailTaken && (
          <p className="-mt-2 text-xs text-muted-foreground">
            <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
              Sign in instead
            </Link>{" "}
            or{" "}
            <Link href="/forgot-password" className="font-medium text-foreground underline-offset-4 hover:underline">
              reset your password
            </Link>
            .
          </p>
        )}

        <Field label="Workspace name" optional error={errors.workspaceName?.message} hint="You can rename it or invite teammates later.">
          {(a) => <Input {...a} {...register("workspaceName")} autoComplete="organization" className="h-9" placeholder="Acme Research" />}
        </Field>

        <Field label="Password" error={errors.password?.message} hint={<PasswordChecklist value={password} />}>
          {(a) => <PasswordInput {...a} {...register("password")} autoComplete="new-password" />}
        </Field>
        {errors.password && <PasswordChecklist value={password} />}

        <Button type="submit" className="h-9 w-full" disabled={isSubmitting}>
          {isSubmitting && <LoaderCircle className="animate-spin" />}
          {isSubmitting ? "Creating account…" : "Create account"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={next === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(next)}`} className="font-medium text-foreground underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}

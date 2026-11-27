"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Unlink } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { AuthRequestError, authClient } from "@/lib/auth/client";
import { passwordIsValid } from "@/lib/auth/constants";
import { AuthHeader, Field, FormAlert, PasswordChecklist, PasswordInput } from "./form-parts";

const schema = z
  .object({
    password: z.string().refine(passwordIsValid, "Choose a password that meets every requirement below"),
    confirm: z.string().min(1, "Re-enter the new password"),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords don't match" });
type Values = z.infer<typeof schema>;

function InvalidLink({ title, description }: { title: string; description: string }) {
  return (
    <div className="text-center">
      <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <Unlink className="size-5" />
      </div>
      <AuthHeader title={title} description={description} />
      <Button className="h-9 w-full" asChild>
        <Link href="/forgot-password">Request a new link</Link>
      </Button>
    </div>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [expired, setExpired] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } });
  const password = useWatch({ control, name: "password" });

  if (token.length < 20) {
    return <InvalidLink title="This link is incomplete" description="Open the reset link from your email again, or request a new one." />;
  }
  if (expired) {
    return <InvalidLink title="This link has expired" description="Reset links work once and expire after 30 minutes. Request a new one to continue." />;
  }

  const onSubmit = handleSubmit(async ({ password: newPassword }) => {
    setFormError(null);
    try {
      await authClient.confirmPasswordReset(token, newPassword);
      router.replace("/login?reset=1");
    } catch (err) {
      if (err instanceof AuthRequestError && (err.code === "invalid_reset_token" || err.fields.token)) {
        setExpired(true);
        return;
      }
      setFormError(err instanceof AuthRequestError ? (err.fields.password ?? err.message) : "Something went wrong. Try again.");
    }
  });

  return (
    <>
      <AuthHeader title="Choose a new password" description="You'll be signed out on every device and can sign in with the new password." />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <FormAlert>{formError}</FormAlert>}
        <Field label="New password" error={errors.password?.message} hint={<PasswordChecklist value={password} />}>
          {(a) => <PasswordInput {...a} {...register("password")} autoComplete="new-password" autoFocus />}
        </Field>
        {errors.password && <PasswordChecklist value={password} />}
        <Field label="Confirm new password" error={errors.confirm?.message}>
          {(a) => <PasswordInput {...a} {...register("confirm")} autoComplete="new-password" />}
        </Field>
        <Button type="submit" className="h-9 w-full" disabled={isSubmitting}>
          {isSubmitting && <LoaderCircle className="animate-spin" />}
          {isSubmitting ? "Updating…" : "Update password"}
        </Button>
      </form>
    </>
  );
}

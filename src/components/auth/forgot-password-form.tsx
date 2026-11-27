"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, LoaderCircle, MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthRequestError, authClient } from "@/lib/auth/client";
import { AuthHeader, Field, FormAlert } from "./form-parts";

const schema = z.object({
  email: z.string().trim().min(1, "Enter your email address").pipe(z.email("Enter a valid email address")),
});
type Values = z.infer<typeof schema>;

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "" } });

  const onSubmit = handleSubmit(async ({ email }) => {
    setFormError(null);
    try {
      await authClient.requestPasswordReset(email);
      setSentTo(email);
    } catch (err) {
      setFormError(err instanceof AuthRequestError ? err.message : "Something went wrong. Try again.");
    }
  });

  if (sentTo) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MailCheck className="size-5" />
        </div>
        <AuthHeader
          title="Check your email"
          description={
            <>
              If an account exists for <span className="font-medium text-foreground">{sentTo}</span>, we&apos;ve sent a link to reset
              your password. It expires in 30 minutes.
            </>
          }
        />
        <div className="space-y-2">
          <Button variant="outline" className="h-9 w-full" onClick={() => setSentTo(null)}>
            Use a different email
          </Button>
          <Button variant="ghost" className="h-9 w-full" asChild>
            <Link href="/login">
              <ArrowLeft /> Back to sign in
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <AuthHeader title="Reset your password" description="Enter the email you signed up with and we'll send you a reset link." />
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <FormAlert>{formError}</FormAlert>}
        <Field label="Email" error={errors.email?.message}>
          {(a) => <Input {...a} {...register("email")} type="email" autoComplete="email" inputMode="email" autoFocus className="h-9" placeholder="you@company.com" />}
        </Field>
        <Button type="submit" className="h-9 w-full" disabled={isSubmitting}>
          {isSubmitting && <LoaderCircle className="animate-spin" />}
          {isSubmitting ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="inline-flex items-center gap-1.5 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          <ArrowLeft className="size-3.5" /> Back to sign in
        </Link>
      </p>
    </>
  );
}

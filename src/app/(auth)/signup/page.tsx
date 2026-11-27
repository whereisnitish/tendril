import type { Metadata } from "next";
import { AuthPage } from "@/components/auth/auth-page";
import { SignupForm } from "@/components/auth/signup-form";

export const metadata: Metadata = { title: "Create account" };

export default function SignupPage() {
  return (
    <AuthPage>
      <SignupForm />
    </AuthPage>
  );
}

import { Sprout } from "lucide-react";
import Link from "next/link";
import { AuthShowcase } from "@/components/auth/auth-showcase";
import { APP_NAME } from "@/lib/config";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <AuthShowcase />

      <div className="relative flex min-h-svh flex-col overflow-hidden">
        {/* Soft brand glow behind the form. Decorative only. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-96 max-w-xl rounded-full bg-primary/10 blur-3xl" />

        {/* Small screens don't show the showcase panel: keep the logo and the one-line pitch. */}
        <header className="relative px-5 pt-6 sm:px-8 lg:hidden">
          <Link href="/" className="inline-flex items-center gap-2 rounded-md text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-700 text-primary-foreground">
              <Sprout className="size-4" />
            </span>
            {APP_NAME}
          </Link>
          <p className="mt-3 text-sm text-muted-foreground">AI agents that use a real browser. Watch them work live.</p>
        </header>

        <main className="relative flex flex-1 items-start justify-center px-5 pt-8 pb-12 sm:items-center sm:px-8 sm:pt-0">
          <div className="w-full max-w-sm">{children}</div>
        </main>

        <footer className="relative px-5 pb-6 text-center text-xs text-muted-foreground">
          Your LLM keys are encrypted at rest and never shown again after you save them.
        </footer>
      </div>
    </div>
  );
}

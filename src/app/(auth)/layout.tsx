import { MousePointerClick } from "lucide-react";
import Link from "next/link";
import { APP_NAME } from "@/lib/config";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="relative flex min-h-svh flex-col overflow-hidden">
      {/* Soft brand glow behind the card. Decorative only. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-96 max-w-3xl rounded-full bg-primary/15 blur-3xl"
      />
      <header className="relative px-4 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2 rounded-md text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-700 text-primary-foreground">
            <MousePointerClick className="size-4" />
          </span>
          {APP_NAME}
        </Link>
      </header>
      <main className="relative flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:items-center sm:pt-0">
        <div className="w-full max-w-sm rounded-xl border bg-card/80 p-6 shadow-xl shadow-black/20 backdrop-blur sm:p-8">{children}</div>
      </main>
      <footer className="relative px-4 pb-6 text-center text-xs text-muted-foreground">
        Your LLM keys are encrypted at rest and never shown again after you save them.
      </footer>
    </div>
  );
}

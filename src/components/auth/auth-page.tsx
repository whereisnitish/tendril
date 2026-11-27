import { ServerCrash } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** Server-side: is a backend configured for authentication? */
export const authEnabled = Boolean(process.env.BACKEND_API_URL);

function FormSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <Skeleton className="mx-auto h-6 w-40" />
      <Skeleton className="mx-auto h-4 w-56" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="text-center">
      <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <ServerCrash className="size-5" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight">The backend isn&apos;t configured</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">
        Set <code className="rounded bg-muted px-1 py-0.5 text-xs">BACKEND_API_URL</code>, <code className="rounded bg-muted px-1 py-0.5 text-xs">NEXT_PUBLIC_API_BASE_URL</code>{" "}
        and <code className="rounded bg-muted px-1 py-0.5 text-xs">NEXT_PUBLIC_WS_URL</code>, then rebuild and restart the app.
      </p>
    </div>
  );
}

/**
 * Wraps an auth form. The forms read the query string (`?next=`, `?token=`),
 * which is request-time data, so they render inside a Suspense boundary.
 */
export function AuthPage({ children }: { children: ReactNode }) {
  if (!authEnabled) return <NotConfigured />;
  return <Suspense fallback={<FormSkeleton />}>{children}</Suspense>;
}

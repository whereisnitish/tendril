import type { Metadata } from "next";
import { Suspense } from "react";
import { SessionMonitorSkeleton, SessionMonitorView } from "@/components/sessions/session-monitor-view";

export const metadata: Metadata = { title: "Live Session" };

export default function SessionPage({ params }: PageProps<"/dashboard/sessions/[id]">) {
  return (
    <Suspense fallback={<SessionMonitorSkeleton />}>
      {params.then(({ id }) => (
        <SessionMonitorView id={id} />
      ))}
    </Suspense>
  );
}

import { Suspense } from "react";
import { AgentDetailSkeleton, AgentDetailView } from "@/components/agents/agent-detail-view";

export const metadata = { title: "Agent" };

export default function AgentDetailPage({ params }: PageProps<"/dashboard/agents/[id]">) {
  return <Suspense fallback={<AgentDetailSkeleton />}>{params.then(({ id }) => <AgentDetailView id={id} />)}</Suspense>;
}

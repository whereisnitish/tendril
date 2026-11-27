import { Suspense } from "react";
import { BuilderSkeleton, EditAgentView } from "@/components/agents/agent-builder-views";

export const metadata = { title: "Edit agent" };

export default function EditAgentPage({ params }: PageProps<"/dashboard/agents/[id]/edit">) {
  return <Suspense fallback={<BuilderSkeleton />}>{params.then(({ id }) => <EditAgentView id={id} />)}</Suspense>;
}

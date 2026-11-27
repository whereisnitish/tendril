import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { WorkflowsView } from "@/components/workflows/workflows-view";

export const metadata: Metadata = { title: "Workflows" };

export default function WorkflowsPage() {
  return (
    <PageContainer>
      <WorkflowsView />
    </PageContainer>
  );
}

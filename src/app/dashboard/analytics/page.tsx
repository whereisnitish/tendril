import type { Metadata } from "next";
import { AnalyticsView } from "@/components/analytics/analytics-view";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/shared/page-header";

export const metadata: Metadata = { title: "Usage & Analytics" };

export default function AnalyticsPage() {
  return (
    <PageContainer>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Usage & Analytics
          </span>
        }
        description="Execution volume, reliability, LLM token spend and how each agent and model performs."
      />
      <AnalyticsView />
    </PageContainer>
  );
}

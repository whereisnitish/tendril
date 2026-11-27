import type { Metadata } from "next";
import { HistoryView } from "@/components/history/history-view";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/shared/page-header";

export const metadata: Metadata = { title: "Execution History" };

export default function HistoryPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Execution History"
        description="Every task run across your agents, with timelines, tool calls, screenshots, logs and final output."
      />
      <HistoryView />
    </PageContainer>
  );
}

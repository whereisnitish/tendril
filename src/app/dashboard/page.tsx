import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { OverviewView } from "@/components/overview/overview-view";

export const metadata: Metadata = { title: "Overview" };

export default function DashboardPage() {
  return (
    <PageContainer>
      <OverviewView />
    </PageContainer>
  );
}

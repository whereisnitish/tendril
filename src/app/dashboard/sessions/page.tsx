import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { SessionsListView } from "@/components/sessions/sessions-list-view";

export const metadata: Metadata = { title: "Browser Sessions" };

export default function SessionsPage() {
  return (
    <PageContainer>
      <SessionsListView />
    </PageContainer>
  );
}

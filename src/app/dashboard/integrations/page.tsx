import type { Metadata } from "next";
import { IntegrationsView } from "@/components/integrations/integrations-view";
import { PageContainer } from "@/components/layout/page-container";

export const metadata: Metadata = { title: "Integrations" };

export default function IntegrationsPage() {
  return (
    <PageContainer>
      <IntegrationsView />
    </PageContainer>
  );
}

import type { Metadata } from "next";
import { ApiKeysView } from "@/components/integrations/api-keys-view";
import { PageContainer } from "@/components/layout/page-container";

export const metadata: Metadata = { title: "API Keys" };

export default function ApiKeysPage() {
  return (
    <PageContainer>
      <ApiKeysView />
    </PageContainer>
  );
}

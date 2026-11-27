import type { Metadata } from "next";
import { Suspense } from "react";
import { ExecutionDetailSkeleton, ExecutionDetailView } from "@/components/history/execution-detail-view";
import { PageContainer } from "@/components/layout/page-container";

export const metadata: Metadata = { title: "Execution details" };

export default function ExecutionDetailPage({ params }: PageProps<"/dashboard/history/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<ExecutionDetailSkeleton />}>{params.then(({ id }) => <ExecutionDetailView id={id} />)}</Suspense>
    </PageContainer>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContainer } from "@/components/layout/page-container";
import { CreateTaskView } from "@/components/tasks/create-task-view";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Create task" };

function CreateTaskSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Skeleton className="h-80 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    </div>
  );
}

export default function NewTaskPage({ searchParams }: PageProps<"/dashboard/tasks/new">) {
  return (
    <PageContainer>
      <Suspense fallback={<CreateTaskSkeleton />}>
        {searchParams.then((sp) => (
          <CreateTaskView defaultAgentId={typeof sp.agent === "string" ? sp.agent : undefined} />
        ))}
      </Suspense>
    </PageContainer>
  );
}

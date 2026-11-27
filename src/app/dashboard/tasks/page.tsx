import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-container";
import { TasksView } from "@/components/tasks/tasks-view";

export const metadata: Metadata = { title: "Tasks" };

export default function TasksPage() {
  return (
    <PageContainer>
      <TasksView />
    </PageContainer>
  );
}

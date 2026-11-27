import { Suspense } from "react";
import { PageContainer } from "@/components/layout/page-container";
import { SettingsNav, SettingsNavFallback } from "@/components/settings/settings-nav";
import { PageHeader } from "@/components/shared/page-header";

export default function SettingsLayout({ children }: LayoutProps<"/dashboard/settings">) {
  return (
    <PageContainer>
      <PageHeader title="Settings" description="Manage your workspace, team, security policies and limits." />
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
        <aside className="lg:w-52 lg:shrink-0">
          <div className="lg:sticky lg:top-20">
            <Suspense fallback={<SettingsNavFallback />}>
              <SettingsNav />
            </Suspense>
          </div>
        </aside>
        <div className="min-w-0 flex-1 space-y-6">{children}</div>
      </div>
    </PageContainer>
  );
}

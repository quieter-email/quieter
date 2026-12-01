import { LoadingState } from "@quieter/app/components/loading-page";
import { Skeleton } from "@quieter/ui/skeleton";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import type { ReactNode } from "react";

export const settingsFrameClassName =
  "pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0";

export const SettingsContentFrame = ({
  children,
  mobileMenu,
  scrollKey,
}: {
  children: ReactNode;
  mobileMenu: ReactNode;
  scrollKey?: string;
}) => (
  <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
    <WorkspaceSection>
      <div className="px-4 pt-3 lg:hidden">{mobileMenu}</div>
      <div className="min-h-0 flex-1 overflow-y-auto" key={scrollKey}>
        <div className="mx-auto w-full max-w-180 space-y-6 px-5 py-8 md:px-8 md:py-14">
          {children}
        </div>
      </div>
    </WorkspaceSection>
  </main>
);

export const SettingsBreadcrumbSkeleton = () => (
  <div aria-hidden className="flex h-lh items-center text-caption">
    <Skeleton className="h-2 w-32" />
  </div>
);

export const SettingsPanelLoading = ({ label }: { label: string }) => (
  <LoadingState className="py-24" label={label} />
);

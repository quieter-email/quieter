import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import { TEAM_SETTINGS_NAV } from "@quieter/app/features/settings/domain/settings-destination";
import { Skeleton } from "@quieter/ui/skeleton";
import type { ReactNode } from "react";

export const SETTINGS_PERSONAL_NAV = [
  { tab: "account", title: "Account" },
  { tab: "billing", title: "Billing" },
  { tab: "appearance", title: "Preferences" },
  { tab: "ai", title: "Memories" },
  { tab: "connectors", title: "Connected apps" },
] as const;

export const SettingsSidebarLayout = ({
  children,
  header,
  search,
}: {
  children: ReactNode;
  header: ReactNode;
  search: ReactNode;
}) => (
  <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6">
    <div className="-mt-px mb-2.75 flex items-center justify-between px-1">
      {header}
    </div>
    <div className="mb-4 px-1">{search}</div>
    {children}
  </div>
);

export const SettingsSidebarNavigation = ({
  children,
}: {
  children: ReactNode;
}) => (
  <nav aria-label="Settings" className="space-y-4 p-1">
    {children}
  </nav>
);

export const SettingsSidebarGroup = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <div className="space-y-0">
    <p className="mb-1 px-3 text-caption font-medium text-muted-fg">{title}</p>
    {children}
  </div>
);

const SettingsSidebarRowSkeleton = () => (
  <SidebarNavItem disabled nativeButton={false} render={<div />}>
    <Skeleton className="size-3.5 shrink-0" />
    <Skeleton className="h-2 w-24" />
  </SidebarNavItem>
);

export const SettingsTeamNavLoading = () => (
  <div aria-hidden>
    {TEAM_SETTINGS_NAV.map(({ view }) => (
      <div key={view}>
        <SettingsSidebarRowSkeleton />
        {view === "members" ? <SettingsSidebarRowSkeleton /> : null}
      </div>
    ))}
  </div>
);

export const SettingsSidebarLoading = () => (
  <SettingsSidebarLayout
    header={<SettingsSidebarRowSkeleton />}
    search={<Skeleton className="h-7 w-full" />}
  >
    <SettingsSidebarNavigation>
      <SettingsSidebarGroup title="Personal">
        {SETTINGS_PERSONAL_NAV.map(({ tab }) => (
          <SettingsSidebarRowSkeleton key={tab} />
        ))}
        {isDemoModeAvailable() ? <SettingsSidebarRowSkeleton /> : null}
      </SettingsSidebarGroup>
      <SettingsSidebarGroup title="Team settings">
        <Skeleton className="mb-2 h-7 w-full" />
        <SettingsTeamNavLoading />
      </SettingsSidebarGroup>
    </SettingsSidebarNavigation>
  </SettingsSidebarLayout>
);

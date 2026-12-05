import type { ReactNode } from "react";

export const SETTINGS_PERSONAL_NAV = [
  { tab: "account", title: "Account" },
  { tab: "billing", title: "Billing" },
  { tab: "overview", title: "Preferences" },
  { tab: "appearance", title: "Appearance" },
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

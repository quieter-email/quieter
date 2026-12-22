import type { ReactNode } from "react";

export const SETTINGS_PERSONAL_NAV = [
  { tab: "account", title: "Account" },
  { tab: "billing", title: "Billing" },
  { tab: "overview", title: "Preferences" },
  { tab: "appearance", title: "Appearance" },
  { tab: "ai", title: "AI and memories" },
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
  <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6 lg:px-3.5 lg:pt-7 lg:pb-4">
    <div className="mb-3 flex items-center justify-between px-1 lg:px-0">
      {header}
    </div>
    <div className="mb-4 px-1 lg:px-0">{search}</div>
    {children}
  </div>
);

export const SettingsSidebarNavigation = ({
  children,
}: {
  children: ReactNode;
}) => (
  <nav aria-label="Settings" className="space-y-5 p-1 lg:px-0">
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
  <div className="flex flex-col">
    <p className="mb-1 px-3 text-caption font-medium text-muted-fg lg:px-2.5">
      {title}
    </p>
    {children}
  </div>
);

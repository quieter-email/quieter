import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import {
  SettingsCard,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import type { ReactNode } from "react";

export const settingsFrameClassName =
  "pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0";

export const SettingsContentFrame = ({
  children,
  mobileMenu,
}: {
  children: ReactNode;
  mobileMenu: ReactNode;
}) => (
  <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
    <WorkspaceSection>
      <div className="px-4 pt-3 lg:hidden">{mobileMenu}</div>
      <div className="min-h-0 flex-1 overflow-y-auto">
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

export const SettingsPanelSkeleton = ({ label }: { label: string }) => (
  <div>
    <output className="sr-only">{label}</output>
    <SettingsCard>
      {["w-24", "w-32", "w-20"].map((width) => (
        <div
          className={settingsSurfaceVariants({ variant: "rowShell" })}
          key={width}
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className={width}>
              <Skeleton className="h-3 w-full" />
            </div>
            <Skeleton className="h-2 w-52 max-w-full" />
          </div>
          <Skeleton className="h-8 w-18 shrink-0" />
        </div>
      ))}
    </SettingsCard>
  </div>
);

export const SettingsLoadingPage = ({
  tab = "overview",
}: {
  tab?: SettingsTab;
}) => (
  <div className={settingsFrameClassName}>
    <aside aria-hidden className="hidden w-64 shrink-0 space-y-6 p-6 lg:block">
      <p className="text-caption text-muted-fg">Back to mail</p>
      <div className="space-y-3">
        <p className="text-caption text-muted-fg">Personal</p>
        {[
          "Account",
          "Billing",
          "Preferences",
          "Memories",
          "Connected apps",
        ].map((label) => (
          <p className="text-body-sm" key={label}>
            {label}
          </p>
        ))}
      </div>
      <div className="space-y-3">
        <p className="text-caption text-muted-fg">Team settings</p>
        <Skeleton className="h-9 w-full" />
        {[
          "General",
          "Members & access",
          "Mailboxes",
          "Divisions",
          "Domains",
          "Delivery",
          "Usage & limits",
          "API keys",
        ].map((label) => (
          <p className="text-body-sm" key={label}>
            {label}
          </p>
        ))}
      </div>
    </aside>
    <SettingsContentFrame
      mobileMenu={<Skeleton aria-hidden className="size-7" />}
    >
      <SettingsBreadcrumbSkeleton />
      <SettingsPageHeader title={SETTINGS_TITLES[tab]} />
      <SettingsPanelSkeleton label="Loading settings" />
    </SettingsContentFrame>
  </div>
);

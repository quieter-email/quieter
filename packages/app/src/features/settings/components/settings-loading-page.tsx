import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import {
  SettingsCard,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import { WorkspaceSection } from "@quieter/ui/workspace-section";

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
  <div className="flex h-dvh text-fg">
    <aside aria-hidden className="hidden w-68 shrink-0 space-y-6 p-6 lg:block">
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
    <main className="relative min-w-0 flex-1">
      <WorkspaceSection>
        <div className="mx-auto w-full max-w-180 space-y-6 px-5 py-8 md:px-8 md:py-14">
          <SettingsPageHeader title={SETTINGS_TITLES[tab]} />
          <SettingsPanelSkeleton label="Loading settings" />
        </div>
      </WorkspaceSection>
    </main>
  </div>
);

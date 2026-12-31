import { AccountBillingPanel } from "@quieter/app/features/settings/components/account-billing-panel";
import { AccountSettingsPanel } from "@quieter/app/features/settings/components/account-settings-panel";
import { AiSettingsPanel } from "@quieter/app/features/settings/components/ai-settings-panel";
import { AppearanceSettingsPanel } from "@quieter/app/features/settings/components/appearance-settings-panel";
import { ConnectorsSettingsPanel } from "@quieter/app/features/settings/components/connectors-settings-panel";
import { MailboxesSettingsPanel } from "@quieter/app/features/settings/components/mailboxes-settings-panel";
import { OrganizationSettingsPanel } from "@quieter/app/features/settings/components/organization-settings-panel";
import {
  DevelopmentSettingsPanel,
  DevelopmentSettingsUnavailable,
  PreferencesSettingsPanel,
} from "@quieter/app/features/settings/components/preference-settings-panels";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import type { ComponentProps, ComponentType } from "react";

/** Imported up front, not lazily, so every page opens without a loading state. */
export const settingsTabPanels: Record<
  SettingsTab,
  ComponentType<ComponentProps<typeof AccountSettingsPanel>>
> = {
  account: AccountSettingsPanel,
  ai: AiSettingsPanel,
  appearance: AppearanceSettingsPanel,
  billing: AccountBillingPanel,
  connectors: ConnectorsSettingsPanel,
  development: isDemoModeAvailable()
    ? DevelopmentSettingsPanel
    : DevelopmentSettingsUnavailable,
  mailboxes: MailboxesSettingsPanel,
  organization: OrganizationSettingsPanel,
  overview: PreferencesSettingsPanel,
  privacy: PreferencesSettingsPanel,
  reading: PreferencesSettingsPanel,
  shortcuts: AppearanceSettingsPanel,
};

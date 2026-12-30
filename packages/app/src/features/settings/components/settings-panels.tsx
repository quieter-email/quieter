import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { lazy, useState } from "react";
import type { ComponentType } from "react";

const createSettingsPanel = <Module, Props extends object>(
  importPanel: () => Promise<Module>,
  selectPanel: (module: Module) => ComponentType<Props>
) => {
  let loaded: { default: ComponentType<Props> } | undefined;
  let loading: Promise<{ default: ComponentType<Props> }> | undefined;

  const importComponent = async () => {
    try {
      loaded = { default: selectPanel(await importPanel()) };
      return loaded;
    } catch (error) {
      loading = undefined;
      throw error;
    }
  };

  const LazyPanel = lazy(async () => await (loading ??= importComponent()));
  const fallback = { default: LazyPanel };
  const Panel = (props: Props) => {
    // oxlint-disable-next-line react/hook-use-state -- Keep the mounted component type stable after a cold entry suspends.
    const [{ default: Component }] = useState(loaded ?? fallback);
    return <Component {...props} />;
  };

  return {
    Panel,
    preload: async () => {
      if (loaded === undefined) {
        await (loading ??= importComponent());
      }
    },
  };
};

const AccountSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/account-settings-panel"),
  (module) => module.AccountSettingsPanel
);
const AccountBillingPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/account-billing-panel"),
  (module) => module.AccountBillingPanel
);
const AiSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/ai-settings-panel"),
  (module) => module.AiSettingsPanel
);
const ConnectorsSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/connectors-settings-panel"),
  (module) => module.ConnectorsSettingsPanel
);
const MailboxesSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/mailboxes-settings-panel"),
  (module) => module.MailboxesSettingsPanel
);
const OrganizationSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/organization-settings-panel"),
  (module) => module.OrganizationSettingsPanel
);

const AppearanceSettingsPanel = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/appearance-settings-panel"),
  (module) => module.AppearanceSettingsPanel
);

const loadPreferences = async () =>
  await import("@quieter/app/features/settings/components/preference-settings-panels");

const PreferencesSettingsPanel = createSettingsPanel(
  loadPreferences,
  (module) => module.PreferencesSettingsPanel
);
const DevelopmentSettingsPanel = createSettingsPanel(
  loadPreferences,
  (module) => module.DevelopmentSettingsPanel
);
const DevelopmentSettingsUnavailable = createSettingsPanel(
  loadPreferences,
  (module) => module.DevelopmentSettingsUnavailable
);

export const settingsScreen = createSettingsPanel(
  async () =>
    await import("@quieter/app/features/settings/components/settings-screen"),
  (module) => module.SettingsScreen
);

export const settingsTabPanels = {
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
} satisfies Record<SettingsTab, typeof AccountSettingsPanel>;

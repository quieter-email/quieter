import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";

export const SETTINGS_TITLES = {
  account: "Account",
  ai: "AI and memories",
  appearance: "Appearance",
  billing: "Billing",
  connectors: "Connected apps",
  development: "Development",
  mailboxes: "Mailboxes",
  organization: "Team settings",
  overview: "Preferences",
  privacy: "Preferences",
  reading: "Preferences",
  shortcuts: "Appearance",
} as const satisfies Record<SettingsTab, string>;

/** The sidebar destination each tab, including legacy aliases, belongs to. */
export const SETTINGS_NAV_TAB = {
  account: "account",
  ai: "ai",
  appearance: "appearance",
  billing: "billing",
  connectors: "connectors",
  development: "development",
  mailboxes: "mailboxes",
  organization: "organization",
  overview: "overview",
  privacy: "overview",
  reading: "overview",
  shortcuts: "appearance",
} as const satisfies Record<SettingsTab, SettingsTab>;

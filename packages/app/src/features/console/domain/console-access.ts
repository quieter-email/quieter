import type { OrganizationSettingsView } from "@quieter/app/features/settings/domain/organization-settings-view";
import type { ConsoleView } from "@quieter/app/route-search";

const consoleSettings = {
  "api-keys": "admin",
  domains: "admin",
  suppressions: "admin",
} as const satisfies Partial<
  Record<OrganizationSettingsView, "admin" | "member">
>;

export const isConsoleSetting = (
  view: OrganizationSettingsView | undefined
): view is keyof typeof consoleSettings => {
  if (view === undefined) {
    return false;
  }
  return Object.hasOwn(consoleSettings, view);
};

export const consoleAccess = {
  ...consoleSettings,
  delivery: "admin",
  emails: "member",
  mailboxes: "member",
  members: "member",
  setup: "admin",
  start: "admin",
} as const satisfies Record<ConsoleView | "mailboxes", "admin" | "member">;

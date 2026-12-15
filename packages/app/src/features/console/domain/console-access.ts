import type { OrganizationSettingsView } from "@quieter/app/features/settings/domain/organization-settings-view";
import type { ConsoleView } from "@quieter/app/route-search";
import {
  consoleSettings,
  consoleAccess as access,
} from "@quieter/mail/workspace";

export const isConsoleSetting = (
  view: OrganizationSettingsView | undefined
): view is keyof typeof consoleSettings => {
  if (view === undefined) {
    return false;
  }
  return Object.hasOwn(consoleSettings, view);
};

export const consoleAccess = access satisfies Record<
  ConsoleView,
  "admin" | "member"
>;

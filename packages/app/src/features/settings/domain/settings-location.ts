import { settingsLocationSchema } from "@quieter/app/route-search";
import type { SettingsLocation } from "@quieter/app/route-search";

const SETTINGS_MENU: Partial<SettingsLocation> = { menu: true };

/**
 * Opens settings over the current page. Without a location, narrow screens
 * start at the list of pages and wide screens at Preferences.
 */
export const openSettings =
  (location: Partial<SettingsLocation> = SETTINGS_MENU) =>
  <Search extends object>(previous: Search) => ({
    ...previous,
    settings: settingsLocationSchema.parse(location),
  });

export const closeSettings = <Search extends object>(previous: Search) => ({
  ...previous,
  settings: undefined,
});

"use client";

import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsHasIntro } from "@quieter/app/features/settings/domain/settings-title";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";

/** Stands in for a whole page, so its rows appear where the page will put them. */
export const SettingsPageLoading = ({ label }: { label: string }) => (
  <SettingsRowsLoading
    intro={settingsHasIntro(useSettingsLocation())}
    label={label}
  />
);

"use client";

import { useOptionalSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsHasIntro } from "@quieter/app/features/settings/domain/settings-title";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";

/** Stands in for a whole page, so its rows appear where the page will put them. */
export const SettingsPageLoading = ({ label }: { label: string }) => {
  // Console shows some of these pages without the dialog.
  const location = useOptionalSettingsLocation();
  return (
    <SettingsRowsLoading
      intro={location !== null && settingsHasIntro(location)}
      label={label}
    />
  );
};

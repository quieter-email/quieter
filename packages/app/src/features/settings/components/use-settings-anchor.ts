import type { SettingsSectionId } from "@quieter/app/features/settings/domain/settings-destination";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useEffect, useRef } from "react";

export const useSettingsAnchor = (anchor: SettingsSectionId | undefined) => {
  const { section } = settingsRouteApi.useSearch();
  const ref = useRef<HTMLDivElement>(null);
  const selected = anchor !== undefined && section === anchor;
  useEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView({ block: "center" });
    }
  }, [selected]);
  return { ref, selected };
};

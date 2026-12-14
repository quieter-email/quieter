import type { SettingsSectionId } from "@quieter/app/features/settings/domain/settings-destination";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useLayoutEffect, useRef } from "react";

export const useSettingsAnchor = (anchor: SettingsSectionId | undefined) => {
  const section = settingsRouteApi.useSearch({
    select: (search) => search.section,
    shouldThrow: false,
  });
  const ref = useRef<HTMLDivElement>(null);
  const selected = anchor !== undefined && section === anchor;
  useLayoutEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView({ block: "center" });
    }
  }, [selected]);
  return { ref, selected };
};

import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useLayoutEffect, useRef } from "react";

export const useSettingsAnchor = (title: string) => {
  const { section } = settingsRouteApi.useSearch();
  const ref = useRef<HTMLDivElement>(null);
  const selected =
    section !== "" &&
    section ===
      title
        .toLowerCase()
        .replaceAll(/[^a-z0-9]+/gu, "-")
        .replaceAll(/^-|-$/gu, "");
  useLayoutEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView({ block: "center" });
    }
  }, [selected]);
  return { ref, selected };
};

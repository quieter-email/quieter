import { writeSettingsParam } from "@quieter/app/route-search";
import { defaultStringifySearch } from "@tanstack/react-router";

/** Leaves empty values out of the URL and keeps the settings param readable. */
export const stringifySearch = (search: Record<string, unknown>) =>
  defaultStringifySearch(
    Object.fromEntries(
      Object.entries({
        ...search,
        settings: writeSettingsParam(search.settings),
      }).filter(
        ([, value]) => value !== undefined && value !== null && value !== ""
      )
    )
  );

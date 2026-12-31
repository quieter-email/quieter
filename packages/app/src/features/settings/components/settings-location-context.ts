import type { SettingsLocation } from "@quieter/app/route-search";
import { createContext, use } from "react";

/**
 * The page shown in the settings dialog. It outlives the search param, so the
 * dialog keeps its content while it closes. Null outside the dialog, where
 * Console shows some of the same panels.
 */
export const SettingsLocationContext = createContext<SettingsLocation | null>(
  null
);

export const useOptionalSettingsLocation = () => use(SettingsLocationContext);

export const useSettingsLocation = () => {
  const location = use(SettingsLocationContext);
  if (location === null) {
    throw new Error("Settings panels must render inside the settings dialog.");
  }
  return location;
};

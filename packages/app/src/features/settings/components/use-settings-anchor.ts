import type { SettingsSectionId } from "@quieter/app/features/settings/domain/settings-destination";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useLocation } from "@tanstack/react-router";
import { createContext, useContext, useLayoutEffect, useRef } from "react";

/**
 * Off inside search results, where the same settings render a second time and
 * must not take focus from the search field.
 */
export const SettingsAnchorsEnabled = createContext(true);

export const useSettingsAnchor = (anchor: SettingsSectionId | undefined) => {
  const enabled = useContext(SettingsAnchorsEnabled);
  const section = settingsRouteApi.useSearch({
    select: (search) => search.section,
    shouldThrow: false,
  });
  const ref = useRef<HTMLDivElement>(null);
  const selected = enabled && anchor !== undefined && section === anchor;
  const selection = useLocation({
    select: ({ state }): string | undefined => {
      if (!selected) {
        return undefined;
      }
      return "settingsSearchId" in state &&
        typeof state.settingsSearchId === "string"
        ? state.settingsSearchId
        : section;
    },
  });
  useLayoutEffect(() => {
    const target = ref.current;
    if (!selection || !target) {
      return;
    }
    target.scrollIntoView({ block: "center" });
    const control = target.querySelector<HTMLElement>(
      ':is(button, input:not([type="hidden"]), textarea, a[href], [tabindex]):not(:disabled, [aria-disabled="true"], [tabindex="-1"])'
    );
    if (control) {
      control.focus({ preventScroll: true });
      return;
    }
    if (!target.hasAttribute("tabindex")) {
      target.tabIndex = -1;
      target.addEventListener(
        "blur",
        () => {
          target.removeAttribute("tabindex");
        },
        {
          once: true,
        }
      );
    }
    target.focus({ preventScroll: true });
  }, [selection]);
  return { ref, selected };
};

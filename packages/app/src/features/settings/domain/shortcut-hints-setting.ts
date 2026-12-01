"use client";

import { useSyncExternalStore } from "react";

const createShortcutPreference = (key: string) => {
  const changeEvent = `${key}-change`;
  let volatileChoice: boolean | undefined;
  const read = () => {
    try {
      return volatileChoice ?? window.localStorage.getItem(key) !== "false";
    } catch {
      return true;
    }
  };
  const subscribe = (onStoreChange: () => void) => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        volatileChoice = undefined;
        onStoreChange();
      }
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener(changeEvent, onStoreChange);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(changeEvent, onStoreChange);
    };
  };
  const set = (enabled: boolean) => {
    try {
      window.localStorage.setItem(key, String(enabled));
      volatileChoice = undefined;
    } catch {
      volatileChoice = enabled;
    }
    window.dispatchEvent(new Event(changeEvent));
  };
  const useEnabled = () => useSyncExternalStore(subscribe, read, () => true);
  return { set, useEnabled };
};

export const {
  set: setShortcutHintsEnabled,
  useEnabled: useShortcutHintsEnabled,
} = createShortcutPreference("quieter:shortcut-hints-enabled");

export const {
  set: setCharacterShortcutsEnabled,
  useEnabled: useCharacterShortcutsEnabled,
} = createShortcutPreference("quieter:character-shortcuts-enabled");

"use client";

import { useSyncExternalStore } from "react";

/**
 * A device-local choice among closed string options. Falls back to an
 * in-memory choice when storage is unavailable and follows other tabs.
 */
export const createLocalChoicePreference = <const Value extends string>({
  fallback,
  key,
  values,
}: {
  fallback: NoInfer<Value>;
  key: string;
  values: readonly Value[];
}) => {
  const changeEvent = `${key}-change`;
  let snapshot: Value | undefined;
  let volatileChoice: Value | undefined;

  const read = (): Value => {
    if (typeof window === "undefined") {
      return fallback;
    }
    if (volatileChoice !== undefined) {
      return volatileChoice;
    }
    try {
      const stored = window.localStorage.getItem(key);
      snapshot = values.find((value) => value === stored) ?? fallback;
    } catch {
      return snapshot ?? fallback;
    }
    return snapshot;
  };

  const subscribe = (onStoreChange: () => void) => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) {
        return;
      }
      volatileChoice = undefined;
      snapshot = values.find((value) => value === event.newValue) ?? fallback;
      onStoreChange();
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener(changeEvent, onStoreChange);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(changeEvent, onStoreChange);
    };
  };

  const set = (value: Value) => {
    snapshot = value;
    try {
      window.localStorage.setItem(key, value);
      volatileChoice = undefined;
    } catch {
      volatileChoice = value;
    }
    window.dispatchEvent(new Event(changeEvent));
  };

  const useChoice = () =>
    useSyncExternalStore<Value>(subscribe, read, () => fallback);

  return { set, useChoice };
};

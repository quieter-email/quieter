"use client";

import { useCallback, useContext, useSyncExternalStore } from "react";

import { AuthorizedSessionContext } from "../../../components/authorized-session-context";

const EXTERNAL_IMAGES_STORAGE_KEY = "quieter:external-images-enabled";
const EXTERNAL_IMAGES_CHANGE_EVENT = "quieter:external-images-enabled-change";

export const useExternalImagesPreference = () => {
  const session = useContext(AuthorizedSessionContext);
  const key =
    session.kind === "authorized"
      ? `${EXTERNAL_IMAGES_STORAGE_KEY}:${session.userId}`
      : null;
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const handleStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) {
          onStoreChange();
        }
      };

      window.addEventListener("storage", handleStorage);
      window.addEventListener(EXTERNAL_IMAGES_CHANGE_EVENT, onStoreChange);
      return () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(EXTERNAL_IMAGES_CHANGE_EVENT, onStoreChange);
      };
    },
    [key]
  );
  const read = useCallback(() => {
    try {
      return key !== null && window.localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  }, [key]);
  const enabled = useSyncExternalStore(subscribe, read, () => false);

  return {
    canSet: key !== null,
    enabled,
    read,
    setEnabled: (next: boolean) => {
      if (key === null) {
        return;
      }
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        return;
      }
      window.dispatchEvent(new Event(EXTERNAL_IMAGES_CHANGE_EVENT));
    },
    subscribe,
  };
};

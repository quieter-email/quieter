import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { useSyncExternalStore } from "react";

export const MAX_VISIBLE_SIDEBAR_LABELS = 10;

const SIDEBAR_LABEL_VISIBILITY_EVENT =
  "quieter:sidebar-label-visibility-change";

export const computeEffectiveHiddenLabelIds = (
  mailboxProvider: "gmail" | "managed",
  userLabels: MailboxLabel[],
  hiddenLabelIds: Set<string>
) => {
  const effectiveHiddenLabelIds = new Set<string>();
  if (mailboxProvider === "managed") {
    for (const label of userLabels) {
      if (!label.visible) {
        effectiveHiddenLabelIds.add(label.id);
      }
    }
    return effectiveHiddenLabelIds;
  }

  for (const labelId of hiddenLabelIds) {
    effectiveHiddenLabelIds.add(labelId);
  }

  let visibleLabelCount = 0;
  for (const label of userLabels) {
    if (hiddenLabelIds.has(label.id)) {
      continue;
    }
    if (visibleLabelCount >= MAX_VISIBLE_SIDEBAR_LABELS) {
      effectiveHiddenLabelIds.add(label.id);
      continue;
    }
    visibleLabelCount += 1;
  }

  return effectiveHiddenLabelIds;
};

const SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY = "quieter:sidebar-label-visibility";

type HiddenLabels = ReadonlyMap<string, readonly string[]>;

const emptyVisibility: HiddenLabels = new Map();
let storedVisibility = emptyVisibility;
let volatileVisibility = emptyVisibility;
let visibility = emptyVisibility;
let storedValue: string | null | undefined;

const parseHiddenLabelStorage = (raw: string | null): HiddenLabels => {
  const entries = new Map<string, string[]>();
  if (raw === null) {
    return entries;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      for (const [mailboxId, value] of Object.entries(parsed)) {
        if (
          Array.isArray(value) &&
          value.every((item) => typeof item === "string")
        ) {
          entries.set(mailboxId, value);
        }
      }
    }
  } catch {
    // Invalid stored preferences leave labels at their defaults.
  }
  return entries;
};

const readVisibility = () => {
  try {
    const raw = window.localStorage.getItem(
      SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY
    );
    if (raw !== storedValue) {
      storedValue = raw;
      storedVisibility = parseHiddenLabelStorage(raw);
      visibility = new Map([...storedVisibility, ...volatileVisibility]);
    }
  } catch {
    // Keep the last available preferences when browser storage is blocked.
  }
  return visibility;
};

export const readHiddenLabelIds = (mailboxId: string) =>
  new Set(readVisibility().get(mailboxId));

export const writeHiddenLabelIds = (
  mailboxId: string,
  hiddenLabelIds: Set<string>
) => {
  const ids = [...hiddenLabelIds];
  const next = new Map([...readVisibility(), [mailboxId, ids]]);
  try {
    const raw = JSON.stringify(Object.fromEntries(next));
    window.localStorage.setItem(SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY, raw);
    storedValue = raw;
    storedVisibility = next;
    volatileVisibility = emptyVisibility;
  } catch {
    volatileVisibility = new Map(volatileVisibility).set(mailboxId, ids);
  }
  visibility = next;
  window.dispatchEvent(new Event(SIDEBAR_LABEL_VISIBILITY_EVENT));
};

const subscribeToVisibility = (onStoreChange: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY ||
      event.key === null
    ) {
      onStoreChange();
    }
  };
  window.addEventListener(SIDEBAR_LABEL_VISIBILITY_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SIDEBAR_LABEL_VISIBILITY_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
};

export const useSidebarLabelVisibility = () =>
  useSyncExternalStore(
    subscribeToVisibility,
    readVisibility,
    () => emptyVisibility
  );

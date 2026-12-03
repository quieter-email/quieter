import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { useSyncExternalStore } from "react";
import { z } from "zod";

export const MAX_VISIBLE_SIDEBAR_LABELS = 10;

const SIDEBAR_LABEL_VISIBILITY_EVENT =
  "quieter:sidebar-label-visibility-change";

type SidebarLabelVisibility = {
  hiddenIds: readonly string[];
  shownIds: readonly string[];
};

const emptyMailboxVisibility: SidebarLabelVisibility = {
  hiddenIds: [],
  shownIds: [],
};

export const computeEffectiveHiddenLabelIds = (
  mailboxProvider: "gmail" | "managed",
  userLabels: MailboxLabel[],
  { hiddenIds, shownIds }: SidebarLabelVisibility = emptyMailboxVisibility
) => {
  if (mailboxProvider === "managed") {
    return new Set(
      userLabels.filter((label) => !label.visible).map(({ id }) => id)
    );
  }

  const effectiveHiddenLabelIds = new Set(hiddenIds);
  const availableIds = new Set(userLabels.map(({ id }) => id));
  const visibleIds = new Set(
    shownIds
      .filter((id) => availableIds.has(id) && !effectiveHiddenLabelIds.has(id))
      .slice(0, MAX_VISIBLE_SIDEBAR_LABELS)
  );
  for (const label of userLabels) {
    if (effectiveHiddenLabelIds.has(label.id) || visibleIds.has(label.id)) {
      continue;
    }
    if (visibleIds.size >= MAX_VISIBLE_SIDEBAR_LABELS) {
      effectiveHiddenLabelIds.add(label.id);
    } else {
      visibleIds.add(label.id);
    }
  }

  return effectiveHiddenLabelIds;
};

const SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY = "quieter:sidebar-label-visibility";

type VisibilityByMailbox = ReadonlyMap<string, SidebarLabelVisibility>;

const emptyVisibility: VisibilityByMailbox = new Map();
let volatileVisibility = emptyVisibility;
let visibility = emptyVisibility;
let storedValue: string | null | undefined;

const mailboxVisibilitySchema = z.union([
  z.object({ hiddenIds: z.array(z.string()), shownIds: z.array(z.string()) }),
  z.array(z.string()).transform((hiddenIds) => ({ hiddenIds, shownIds: [] })),
]);

const parseVisibilityStorage = (raw: string | null): VisibilityByMailbox => {
  const entries = new Map<string, SidebarLabelVisibility>();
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
        const result = mailboxVisibilitySchema.safeParse(value);
        if (result.success) {
          entries.set(mailboxId, result.data);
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
      visibility = new Map([
        ...parseVisibilityStorage(raw),
        ...volatileVisibility,
      ]);
    }
  } catch {
    // Keep the last available preferences when browser storage is blocked.
  }
  return visibility;
};

export const updateSidebarLabelVisibility = (
  mailboxId: string,
  labelId: string,
  action: "show" | "hide" | "forget"
) => {
  const current = readVisibility();
  const { hiddenIds, shownIds } =
    current.get(mailboxId) ?? emptyMailboxVisibility;
  if (
    action === "forget" &&
    !hiddenIds.includes(labelId) &&
    !shownIds.includes(labelId)
  ) {
    return;
  }
  const hidden = new Set(hiddenIds);
  hidden.delete(labelId);
  if (action === "hide") {
    hidden.add(labelId);
  }
  const shown = shownIds.filter((id) => id !== labelId);
  if (action === "show") {
    shown.unshift(labelId);
  }
  const mailboxVisibility = {
    hiddenIds: [...hidden],
    shownIds: shown.slice(0, MAX_VISIBLE_SIDEBAR_LABELS),
  };
  const next = new Map(current).set(mailboxId, mailboxVisibility);
  try {
    const raw = JSON.stringify(Object.fromEntries(next));
    window.localStorage.setItem(SIDEBAR_LABEL_VISIBILITY_STORAGE_KEY, raw);
    storedValue = raw;
    volatileVisibility = emptyVisibility;
  } catch {
    volatileVisibility = new Map(volatileVisibility).set(
      mailboxId,
      mailboxVisibility
    );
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

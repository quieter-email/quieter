"use client";

import type { IconSvgElement } from "@hugeicons/react";
import { useSyncExternalStore } from "react";
import { z } from "zod";

export type SidebarEntry = {
  countable?: boolean;
  id: string;
  label: string;
  icon?: IconSvgElement;
  color?: string | null;
};
export type SidebarSection = SidebarEntry & {
  group?: {
    orderKey: string;
    layout: SidebarItemLayout;
    items: readonly SidebarEntry[];
  };
};

export const SIDEBAR_SECTIONS = "sections";
export const SIDEBAR_MAIL = "mail";
export const SIDEBAR_TOOLS = "tools";

const defaultMore = { [SIDEBAR_MAIL]: ["trash", "spam", "later"] };

const sidebarPreferencesSchema = z.object({
  collapsed: z.boolean().optional(),
  countEntries: z.array(z.string()),
  more: z.record(z.string(), z.array(z.string())).default(defaultMore),
  order: z.record(z.string(), z.array(z.string())).transform((order) => {
    const sections = order[SIDEBAR_SECTIONS];
    if (sections !== undefined) {
      if (!sections.includes("calendar")) {
        sections.unshift("calendar");
      }
      if (!sections.includes("compose")) {
        sections.unshift("compose");
      }
    }

    const mail = order[SIDEBAR_MAIL];
    if (mail === undefined) {
      return order;
    }
    if (!mail.includes("today")) {
      mail.unshift("today");
    }
    if (!mail.includes("files")) {
      const anchor = mail.includes("inbox") ? "inbox" : "today";
      mail.splice(mail.indexOf(anchor) + 1, 0, "files");
    }
    order[SIDEBAR_MAIL] = mail.filter((id) => id !== "calendar");
    return order;
  }),
  width: z.number().optional(),
});

export type SidebarPreferences = z.infer<typeof sidebarPreferencesSchema>;

export type SidebarItemLayout = {
  order?: readonly string[];
  more?: readonly string[];
};

const defaults: SidebarPreferences = {
  countEntries: [],
  more: defaultMore,
  order: {},
};
const changeEvent = "quieter:sidebar-preferences-change";
const snapshots = new Map<
  string,
  { raw: string; value: SidebarPreferences; volatile?: boolean }
>();

const readSidebarPreferences = (key: string) => {
  const cached = snapshots.get(key);
  if (cached?.volatile === true) {
    return cached.value;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) {
      snapshots.delete(key);
      return defaults;
    }
    if (raw === cached?.raw) {
      return cached.value;
    }
    const result = sidebarPreferencesSchema.safeParse(JSON.parse(raw));
    const value = result.success ? result.data : defaults;
    snapshots.set(key, { raw, value });
    return value;
  } catch {
    return defaults;
  }
};

const subscribe = (notify: () => void) => {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null) {
      snapshots.clear();
    } else {
      snapshots.delete(event.key);
    }
    notify();
  };
  window.addEventListener(changeEvent, notify);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(changeEvent, notify);
    window.removeEventListener("storage", handleStorage);
  };
};

export const useSidebarPreferences = (userId: string) => {
  const key = `quieter:sidebar:${userId}`;
  const preferences = useSyncExternalStore(
    subscribe,
    () => (userId === "" ? defaults : readSidebarPreferences(key)),
    () => defaults
  );

  const updatePreferences = (
    update: (current: SidebarPreferences) => SidebarPreferences
  ) => {
    if (userId === "") {
      return;
    }
    const current = readSidebarPreferences(key);
    const value = update(current);
    if (value === current) {
      return;
    }
    const raw = JSON.stringify(value);
    try {
      window.localStorage.setItem(key, raw);
      snapshots.set(key, { raw, value });
    } catch {
      snapshots.set(key, { raw, value, volatile: true });
    }
    window.dispatchEvent(new Event(changeEvent));
  };

  return { preferences, updatePreferences };
};

export const orderSidebarEntries = <T extends { id: string }>(
  entries: readonly T[],
  order: readonly string[] = []
) => {
  const remaining = new Map(entries.map((entry) => [entry.id, entry]));
  const sorted: T[] = [];
  for (const id of order) {
    const entry = remaining.get(id);
    if (entry !== undefined) {
      sorted.push(entry);
      remaining.delete(id);
    }
  }
  return [...sorted, ...remaining.values()];
};

export const groupSidebarEntries = <T extends { id: string }>(
  entries: readonly T[],
  { order, more }: SidebarItemLayout
) => {
  const primary: T[] = [];
  const secondary: T[] = [];
  const moreIds = new Set(more);
  for (const entry of orderSidebarEntries(entries, order)) {
    (moreIds.has(entry.id) ? secondary : primary).push(entry);
  }
  return { primary, secondary };
};

export const updateSidebarEntryOrder = (
  ids: readonly string[],
  previousOrder: readonly string[] | undefined
) => {
  const visible = new Set(ids);
  const slots = [...new Set([...(previousOrder ?? []), ...ids])];
  const next = ids.values();
  return slots.map((slot) =>
    visible.has(slot) ? (next.next().value ?? slot) : slot
  );
};

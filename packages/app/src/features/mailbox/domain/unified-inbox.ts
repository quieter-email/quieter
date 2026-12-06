import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import { mailboxLabelColorSchema } from "@quieter/mail/mailbox-organization";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import { useMemo, useSyncExternalStore } from "react";

export type UnifiedInboxMailbox = {
  id: string;
  emailAddress: string;
  displayName: string | null;
  provider: "api" | "gmail" | "managed";
  connectionStatus: "connected" | "needs_reconnect";
  grantRole?: string | null;
  importantMailEnabled?: boolean;
};

export const isUnifiedMailboxIncluded = (
  mailbox: Pick<
    UnifiedInboxMailbox,
    "id" | "importantMailEnabled" | "provider"
  >,
  excludedIds: readonly string[],
  category: MailboxCategory
) =>
  mailbox.provider !== "api" &&
  !excludedIds.includes(mailbox.id) &&
  (category !== "important" || mailbox.importantMailEnabled !== false);

export type UnifiedInboxPreferences = {
  excludedIds: string[];
  colors: Record<string, MailboxLabelColor>;
};

const volatilePreferences = new Map<string, string>();

const DEFAULT_COLORS: MailboxLabelColor[] = [
  "blue",
  "cyan",
  "green",
  "orange",
  "pink",
  "purple",
  "yellow",
  "red",
  "gray",
];

export const defaultMailboxColor = (mailboxId: string): MailboxLabelColor => {
  let hash = 0;
  for (const character of mailboxId) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 2_147_483_647;
  }
  return DEFAULT_COLORS[hash % DEFAULT_COLORS.length] ?? "gray";
};

export const readUnifiedInboxPreferences = (
  userId: string,
  storedValue?: string | null
): UnifiedInboxPreferences => {
  const empty = {
    colors: {},
    excludedIds: [],
  } satisfies UnifiedInboxPreferences;
  if (typeof window === "undefined" || !userId) {
    return empty;
  }
  try {
    const raw =
      storedValue === undefined
        ? (volatilePreferences.get(`quieter:unified-inbox:v1:${userId}`) ??
          window.localStorage.getItem(`quieter:unified-inbox:v1:${userId}`))
        : storedValue;
    if (!raw) {
      return empty;
    }
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return empty;
    }
    if (!("version" in value) || value.version !== 1) {
      return empty;
    }
    const excludedIds =
      "excludedIds" in value && Array.isArray(value.excludedIds)
        ? value.excludedIds.filter((id): id is string => typeof id === "string")
        : [];
    const colors: Record<string, MailboxLabelColor> = {};
    if (
      "colors" in value &&
      value.colors !== null &&
      typeof value.colors === "object" &&
      !Array.isArray(value.colors)
    ) {
      for (const [id, color] of Object.entries(value.colors)) {
        const parsedColor = mailboxLabelColorSchema.safeParse(color);
        if (parsedColor.success) {
          colors[id] = parsedColor.data;
        }
      }
    }
    return { colors, excludedIds };
  } catch {
    return empty;
  }
};

export const writeUnifiedInboxPreferences = (
  userId: string,
  preferences: UnifiedInboxPreferences,
  accessibleIds: readonly string[]
): void => {
  if (typeof window === "undefined" || !userId) {
    return;
  }
  const available = new Set(accessibleIds);
  const colors = Object.fromEntries(
    Object.entries(preferences.colors).filter(([id]) => available.has(id))
  );
  const key = `quieter:unified-inbox:v1:${userId}`;
  const value = JSON.stringify({
    colors,
    excludedIds: preferences.excludedIds.filter((id) => available.has(id)),
    version: 1,
  });
  try {
    window.localStorage.setItem(key, value);
    volatilePreferences.delete(key);
  } catch {
    volatilePreferences.set(key, value);
  }
  window.dispatchEvent(new Event("quieter:unified-inbox-change"));
};

const subscribeUnifiedInboxPreferences = (onChange: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) {
      volatilePreferences.clear();
    } else {
      volatilePreferences.delete(event.key);
    }
    onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("quieter:unified-inbox-change", onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("quieter:unified-inbox-change", onChange);
  };
};

export const useUnifiedInboxPreferences = (userId: string) => {
  const raw = useSyncExternalStore(
    subscribeUnifiedInboxPreferences,
    () => {
      try {
        const key = `quieter:unified-inbox:v1:${userId}`;
        return volatilePreferences.get(key) ?? window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null
  );
  return useMemo(() => readUnifiedInboxPreferences(userId, raw), [raw, userId]);
};

export type UnifiedInboxEntry = {
  mailboxId: string;
  message: MessageListItem;
  timestamp: number;
};

const messageTimestamp = (message: MessageListItem): number => {
  const source = message.internalDate ?? message.date;
  if (!source) {
    return 0;
  }
  const numeric = Number(source);
  const time = Number.isFinite(numeric) ? numeric : Date.parse(source);
  return Number.isFinite(time) ? time : 0;
};

type UnifiedInboxSource = {
  mailboxId: string;
  messages: readonly MessageListItem[];
  paginationMessages?: readonly MessageListItem[];
  retainedMessageId?: string | null;
  hasNextPage: boolean;
};

export const getUnifiedInboxPageBoundary = (
  sources: readonly UnifiedInboxSource[]
) => {
  let safeOldestTimestamp = 0;
  let blockingSourceIds: string[] = [];
  const emptySourceIds: string[] = [];
  for (const source of sources) {
    if (!source.hasNextPage) {
      continue;
    }
    const rows =
      source.paginationMessages ??
      source.messages.filter(({ id }) => id !== source.retainedMessageId);
    if (rows.length === 0) {
      emptySourceIds.push(source.mailboxId);
      continue;
    }
    let oldest = Number.POSITIVE_INFINITY;
    for (const message of rows) {
      oldest = Math.min(oldest, messageTimestamp(message));
    }
    if (oldest > safeOldestTimestamp || blockingSourceIds.length === 0) {
      safeOldestTimestamp = oldest;
      blockingSourceIds = [source.mailboxId];
    } else if (oldest === safeOldestTimestamp) {
      blockingSourceIds.push(source.mailboxId);
    }
  }
  return {
    blockingSourceIds:
      emptySourceIds.length > 0 ? emptySourceIds : blockingSourceIds,
    safeOldestTimestamp,
  };
};

export const buildUnifiedInboxEntries = (
  sources: readonly UnifiedInboxSource[],
  seenThreads: ReadonlySet<string>
): UnifiedInboxEntry[] => {
  const { safeOldestTimestamp } = getUnifiedInboxPageBoundary(sources);
  return sources
    .flatMap((source) => {
      const paginationThreadIds = new Set(
        source.paginationMessages?.map((message) => message.threadId)
      );
      return source.messages.flatMap((message) => {
        const timestamp = messageTimestamp(message);
        const retained =
          source.paginationMessages !== undefined &&
          !paginationThreadIds.has(message.threadId);
        const visible =
          message.id === source.retainedMessageId ||
          (retained
            ? seenThreads.has(
                JSON.stringify([source.mailboxId, message.threadId])
              )
            : timestamp === 0 || timestamp >= safeOldestTimestamp);
        return visible
          ? [{ mailboxId: source.mailboxId, message, timestamp }]
          : [];
      });
    })
    .toSorted(
      (left, right) =>
        right.timestamp - left.timestamp ||
        left.mailboxId.localeCompare(right.mailboxId) ||
        left.message.id.localeCompare(right.message.id)
    );
};

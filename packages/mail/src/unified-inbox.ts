import { mailboxLabelNamedColorSchema } from "./mailbox-organization";
import type { MailboxLabelColor } from "./mailbox-organization";
import { getMessageSortTimestamp } from "./messages";
import type { MessageListItem } from "./messages";

export const assignMailboxColors = (
  mailboxIds: readonly string[],
  overrides: Record<string, MailboxLabelColor>
): Map<string, MailboxLabelColor> => {
  const palette = mailboxLabelNamedColorSchema.options.map((color) => ({
    color,
    count: 0,
  }));
  const colors = new Map<string, MailboxLabelColor>();
  for (const id of mailboxIds) {
    const override = overrides[id];
    if (override) {
      colors.set(id, override);
      const entry = palette.find(({ color }) => color === override);
      if (entry) {
        entry.count += 1;
      }
    }
  }
  // Sorting keeps the assignment independent of sidebar order and the active filter.
  for (const id of mailboxIds.toSorted()) {
    if (!colors.has(id)) {
      let [entry] = palette;
      for (const candidate of palette) {
        if (candidate.count < entry.count) {
          entry = candidate;
        }
      }
      colors.set(id, entry.color);
      entry.count += 1;
    }
  }
  return colors;
};

export type UnifiedInboxEntry = {
  mailboxId: string;
  message: MessageListItem;
  timestamp: number;
};

type MailPageSource = {
  messages: readonly MessageListItem[];
  paginationMessages?: readonly MessageListItem[];
  retainedMessageId?: string | null;
  hasNextPage: boolean;
};

type UnifiedInboxSource = MailPageSource & { mailboxId: string };

export const getMailPageBoundary = <Source extends MailPageSource>(
  sources: readonly Source[]
): { blockingSources: Source[]; safeOldestTimestamp: number } => {
  let safeOldestTimestamp = 0;
  let blockingSources: Source[] = [];
  const emptySources: Source[] = [];
  for (const source of sources) {
    if (!source.hasNextPage) {
      continue;
    }
    const rows =
      source.paginationMessages ??
      source.messages.filter(({ id }) => id !== source.retainedMessageId);
    if (rows.length === 0) {
      emptySources.push(source);
      continue;
    }
    let oldest = Number.POSITIVE_INFINITY;
    for (const message of rows) {
      oldest = Math.min(oldest, getMessageSortTimestamp(message));
    }
    if (oldest > safeOldestTimestamp || blockingSources.length === 0) {
      safeOldestTimestamp = oldest;
      blockingSources = [source];
    } else if (oldest === safeOldestTimestamp) {
      blockingSources.push(source);
    }
  }
  return {
    blockingSources: emptySources.length > 0 ? emptySources : blockingSources,
    safeOldestTimestamp,
  };
};

export const buildUnifiedInboxEntries = (
  sources: readonly UnifiedInboxSource[],
  seenThreads: ReadonlySet<string>
): UnifiedInboxEntry[] => {
  const { safeOldestTimestamp } = getMailPageBoundary(sources);
  return sources
    .flatMap((source) => {
      const paginationThreadIds = new Set(
        source.paginationMessages?.map((message) => message.threadId)
      );
      return source.messages.flatMap((message) => {
        const timestamp = getMessageSortTimestamp(message);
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

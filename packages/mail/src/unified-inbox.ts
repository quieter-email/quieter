import type { MailboxLabelColor } from "./mailbox-organization";
import { getMessageSortTimestamp } from "./messages";
import type { MessageListItem } from "./messages";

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

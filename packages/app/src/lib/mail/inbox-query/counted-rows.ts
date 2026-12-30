import {
  isMessageInMailbox,
  isMessageUnread,
  MAILBOX_LABELS,
} from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import {
  getCountedRowsEntry,
  getUnreadInboxQueryKey,
} from "@quieter/app/lib/mail/inbox-query/keys";
import type { CountedRowsEntry } from "@quieter/app/lib/mail/inbox-query/keys";
import { getMailConversationFolder } from "@quieter/mail/messages";
import type { QueryClient } from "@tanstack/react-query";

export const COUNT_CAP = 100;

/**
 * The rows behind a displayed count. Counts keep row IDs because removing the
 * same ID twice is harmless, so an optimistic change stays correct when a
 * refetch already includes it.
 */
export type CountedRows = { ids: string[]; more: boolean };

export const getRowCount = ({ ids, more }: CountedRows) =>
  more ? COUNT_CAP : Math.min(COUNT_CAP, ids.length);

const getCountedRowId = (message: MessageListItem, entry: CountedRowsEntry) =>
  entry === "drafts" ? (message.draftId ?? message.id) : message.threadId;

const hasOtherId = (ids: readonly string[] | undefined, messageId: string) =>
  ids?.some((id) => id !== messageId) === true;

const isCountedRow = (
  message: MessageListItem,
  entry: CountedRowsEntry
): boolean => {
  const isActive = getMailConversationFolder(message) === "active";
  if (entry === "unread") {
    return (
      isActive &&
      (isMessageUnread(message) ||
        hasOtherId(message.threadUnreadMessageIds, message.id))
    );
  }
  if (entry === "inbox") {
    return (
      isMessageInMailbox(message, "inbox") ||
      (isActive &&
        message.threadLabelIds?.includes(MAILBOX_LABELS.inbox) === true &&
        hasOtherId(message.threadInboxIncomingMessageIds, message.id))
    );
  }
  if (entry === "unread-inbox") {
    return isCountedRow(message, "inbox") && isCountedRow(message, "unread");
  }
  if (entry === "done") {
    return (
      isMessageInMailbox(message, "done") &&
      !isMessageInMailbox(message, "later") &&
      !isCountedRow(message, "inbox")
    );
  }
  return isMessageInMailbox(message, entry);
};

const updateCountedRows = (
  queryClient: QueryClient,
  mailboxId: string,
  update: (rows: CountedRows, entry: CountedRowsEntry) => CountedRows
) => {
  for (const queryKey of [
    ["messages", mailboxId],
    getUnreadInboxQueryKey(mailboxId),
  ]) {
    for (const [key, rows] of queryClient.getQueriesData<CountedRows | null>({
      predicate: (query) => getCountedRowsEntry(query.queryKey) !== null,
      queryKey,
    })) {
      const entry = getCountedRowsEntry(key);
      if (!rows || entry === null) {
        continue;
      }
      const next = update(rows, entry);
      if (next !== rows) {
        queryClient.setQueryData<CountedRows>(key, next);
      }
    }
  }
};

const removeRow = (rows: CountedRows, id: string): CountedRows =>
  rows.ids.includes(id)
    ? { ...rows, ids: rows.ids.filter((rowId) => rowId !== id) }
    : rows;

/** Moves a conversation between counts the way its list row moves. */
export const moveCountedRow = (
  queryClient: QueryClient,
  mailboxId: string,
  previous: MessageListItem,
  next: MessageListItem
) => {
  updateCountedRows(queryClient, mailboxId, (rows, entry) => {
    const counted = isCountedRow(next, entry);
    // Another cached message can keep the conversation here, so only act on a change.
    if (counted === isCountedRow(previous, entry)) {
      return rows;
    }
    const id = getCountedRowId(next, entry);
    if (!counted) {
      return removeRow(rows, id);
    }
    return rows.ids.includes(id) ? rows : { ...rows, ids: [...rows.ids, id] };
  });
};

export const removeCountedDraft = (
  queryClient: QueryClient,
  mailboxId: string,
  draft: MessageListItem
) => {
  updateCountedRows(queryClient, mailboxId, (rows, entry) =>
    entry === "drafts" ? removeRow(rows, getCountedRowId(draft, entry)) : rows
  );
};

export const removeCountedInboxThread = (
  queryClient: QueryClient,
  mailboxId: string,
  threadId: string
) => {
  updateCountedRows(queryClient, mailboxId, (rows, entry) =>
    entry === "inbox" || entry === "unread-inbox"
      ? removeRow(rows, threadId)
      : rows
  );
};

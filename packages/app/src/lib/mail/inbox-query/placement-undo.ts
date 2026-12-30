import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import type {
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import { moveCountedRow } from "@quieter/app/lib/mail/inbox-query/counted-rows";
import {
  restoreMessageInQueryData,
  updateMessagesInThreadData,
} from "@quieter/app/lib/mail/inbox-query/data";
import {
  applyMessageToCachedMailboxQueries,
  findMessageInCachedMailboxQueries,
  getCachedMessagesQueries,
} from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query-keys";
import type { QueryClient } from "@tanstack/react-query";

const FOLDER_LABELS: readonly string[] = [
  MAILBOX_LABELS.inbox,
  MAILBOX_LABELS.spam,
  MAILBOX_LABELS.trash,
];
// Moving to Trash also drops these from the cached row.
const PLACEMENT_LABELS = new Set<string>([
  ...FOLDER_LABELS,
  MAILBOX_LABELS.sent,
  MAILBOX_LABELS.drafts,
]);

const getFolderKey = (labelIds: readonly string[] | undefined) =>
  FOLDER_LABELS.filter((id) => labelIds?.includes(id) === true).join(",");

const isSamePlacement = (left: MessageListItem, right: MessageListItem) =>
  getFolderKey(left.labelIds) === getFolderKey(right.labelIds) &&
  getFolderKey(left.threadLabelIds) === getFolderKey(right.threadLabelIds) &&
  left.threadInboxIncomingMessageIds?.length ===
    right.threadInboxIncomingMessageIds?.length;

const restoreLabels = (
  current: readonly string[] | undefined,
  before: readonly string[] | undefined
) =>
  before && [
    ...(current ?? before).filter((id) => !PLACEMENT_LABELS.has(id)),
    ...before.filter((id) => PLACEMENT_LABELS.has(id)),
  ];

/**
 * Remembers where an optimistic action moved mail from, so Undo can put the
 * rows and counts back before the server answers.
 */
export const createPlacementUndo = (
  queryClient: QueryClient,
  mailboxId: string
) => {
  const moves = new Map<
    string,
    {
      after: MessageListItem;
      before: MessageListItem;
      /** Null when only the open conversation holds the message. */
      lists: Set<string> | null;
    }
  >();

  const restoreMessage = (message: MessageListItem) => {
    const move = moves.get(message.id);
    if (move === undefined) {
      return message;
    }
    const { after, before } = move;
    const folder = getFolderKey(message.labelIds);
    // A newer action moved this message somewhere else, so leave it there.
    if (
      folder !== getFolderKey(after.labelIds) &&
      folder !== getFolderKey(before.labelIds)
    ) {
      return message;
    }
    return {
      ...message,
      labelIds: restoreLabels(message.labelIds, before.labelIds),
      threadInboxIncomingMessageIds: before.threadInboxIncomingMessageIds,
      threadLabelIds: restoreLabels(
        message.threadLabelIds,
        before.threadLabelIds
      ),
    };
  };

  return {
    record(before: MessageListItem, after: MessageListItem) {
      // The action can run again over refetched rows that already moved.
      if (isSamePlacement(before, after)) {
        return;
      }
      const lists = moves.get(before.id)?.lists ?? new Set<string>();
      for (const { data, queryKey } of getCachedMessagesQueries(
        queryClient,
        mailboxId
      )) {
        if (
          data?.pages.some((page) =>
            page.messages.some(({ id }) => id === before.id)
          ) === true
        ) {
          lists.add(JSON.stringify(queryKey));
        }
      }
      moves.set(before.id, { after, before, lists });
    },
    recordInThread(before: MessageListItem, after: MessageListItem) {
      // A list row also knows its conversation's placement, so prefer it.
      if (!moves.has(before.id) && !isSamePlacement(before, after)) {
        moves.set(before.id, { after, before, lists: null });
      }
    },
    restore: () => {
      const threadIds = new Set<string>();
      for (const [id, { after, before, lists }] of moves) {
        threadIds.add(before.threadId);
        if (lists === null) {
          continue;
        }
        // The row can be gone from every loaded list after the action.
        const current =
          findMessageInCachedMailboxQueries(queryClient, mailboxId, id) ??
          after;
        const restored = restoreMessage(current);
        if (restored === current) {
          continue;
        }
        moveCountedRow(queryClient, mailboxId, after, restored);
        applyMessageToCachedMailboxQueries(queryClient, mailboxId, restored);
        // Searches and rows past the loaded window need their list put back exactly.
        for (const { data, queryKey } of getCachedMessagesQueries(
          queryClient,
          mailboxId
        )) {
          if (lists.has(JSON.stringify(queryKey))) {
            queryClient.setQueryData(
              queryKey,
              restoreMessageInQueryData(data, restored)
            );
          }
        }
      }
      for (const threadId of threadIds) {
        queryClient.setQueryData(
          getThreadQueryKey(mailboxId, threadId),
          (thread: ThreadMessagesResult | undefined) =>
            updateMessagesInThreadData(
              thread,
              ({ id }) => moves.has(id),
              restoreMessage
            )
        );
      }
    },
  };
};

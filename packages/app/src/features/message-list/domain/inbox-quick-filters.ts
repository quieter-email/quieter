import {
  isInboxPlacementMessage,
  isMessageUnread,
} from "@quieter/mail/messages";
import type { ThreadListEntry } from "@quieter/mail/thread-list";

export const getInboxQuickFilterCounts = (
  threads: readonly ThreadListEntry[],
  includesSent: boolean
) => {
  let attachmentCount: number | undefined = 0;
  let unreadCount: number | undefined = 0;
  for (const thread of threads) {
    const inbox = includesSent
      ? thread.messages.filter(isInboxPlacementMessage)
      : thread.messages;
    if (inbox.length === 0) {
      continue;
    }
    // A conversation summary can include files and unread messages outside Inbox.
    const allInInbox = inbox.length === thread.messageCount;
    if (attachmentCount !== undefined && thread.attachmentCount > 0) {
      if (
        allInInbox ||
        inbox.some((message) => (message.attachments?.length ?? 0) > 0)
      ) {
        attachmentCount += 1;
      } else if (
        thread.messages.reduce(
          (total, message) => total + (message.attachments?.length ?? 0),
          0
        ) < thread.attachmentCount
      ) {
        attachmentCount = undefined;
      }
    }
    if (unreadCount !== undefined && thread.unreadCount > 0) {
      if (allInInbox || inbox.some(isMessageUnread)) {
        unreadCount += 1;
      } else if (
        thread.messages.filter(isMessageUnread).length < thread.unreadCount
      ) {
        unreadCount = undefined;
      }
    }
  }
  return { attachmentCount, unreadCount };
};

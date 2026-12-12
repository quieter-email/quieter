import type { MessageListItem } from "@quieter/app/lib/mail";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import {
  getMessageSortTimestamp,
  isIncomingConversationMessage,
  isIncomingInboxMessage,
  isMessageInMailbox,
} from "@quieter/mail/messages";
import { buildThreadListEntries, parseSender } from "@quieter/mail/thread-list";
import { hashKey, useQueryClient } from "@tanstack/react-query";
import { useMemo, useSyncExternalStore } from "react";

export const getAgendaThreads = (
  messages: readonly MessageListItem[],
  canReply: boolean
) =>
  buildThreadListEntries(messages).flatMap((thread) => {
    const message = thread.anchorMessage;
    if (
      !isIncomingInboxMessage(message) ||
      !isIncomingConversationMessage(message) ||
      isMessageInMailbox(message, "later") ||
      message.threadInboxIncomingMessageIds?.includes(message.id) === false
    ) {
      return [];
    }
    const recipient = message.replyTo
      ? parseSender(message.replyTo).email
      : thread.participants[0].email;
    const priority =
      canReply &&
      (message.threadLatestMessageId === message.id ||
        (message.threadLatestMessageId === undefined &&
          thread.messageCount === 1)) &&
      !!recipient &&
      !/^(?:(?:no|do[._-]?not)[._-]?reply|notifications?|alerts?)@/iu.test(
        recipient
      ) &&
      (thread.isImportant || thread.unreadCount > 0) &&
      !message.otpToken &&
      message.unsubscribeKey?.startsWith("list:") !== true &&
      !message.unsubscribeUrl &&
      !message.unsubscribeMailto;
    return [{ priority, thread, timestamp: getMessageSortTimestamp(message) }];
  });

export const useTodayCount = (mailboxId: string | null, canReply: boolean) => {
  const client = useQueryClient();
  const inbox = useMemo(() => {
    const key = getMessagesQueryKey(mailboxId ?? "", "inbox");
    const hash = hashKey(key);
    return {
      getSnapshot: () =>
        mailboxId && canReply
          ? client.getQueryData<MessagesQueryData>(key)
          : undefined,
      subscribe: (notify: () => void) =>
        client.getQueryCache().subscribe(({ query, type }) => {
          if (
            query.queryHash === hash &&
            (type === "updated" || type === "removed")
          ) {
            queueMicrotask(notify);
          }
        }),
    };
  }, [client, mailboxId, canReply]);
  const data = useSyncExternalStore(
    inbox.subscribe,
    inbox.getSnapshot,
    inbox.getSnapshot
  );
  return useMemo(() => {
    const rows = getAgendaThreads(
      data?.pages.flatMap((page) => page.messages) ?? [],
      true
    );
    const count = rows.filter((row) => row.priority).length;
    return count > 0
      ? `${count}${data?.pages.at(-1)?.nextPageToken ? "+" : ""}`
      : undefined;
  }, [data]);
};

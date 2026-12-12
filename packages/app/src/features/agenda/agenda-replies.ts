import { reportActionError } from "@quieter/app/lib/error-toast";
import { GMAIL_QUERY_STALE_TIME_MS } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getCachedMessagesQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { refreshLoadedMessagesPages } from "@quieter/app/lib/mail/inbox-query/sync";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import {
  isOrganizationApiMailboxId,
  getMessageSortTimestamp,
  isIncomingConversationMessage,
  isIncomingInboxMessage,
  isMessageInMailbox,
} from "@quieter/mail/messages";
import { buildThreadListEntries, parseSender } from "@quieter/mail/thread-list";
import {
  hashKey,
  useQueryClient,
  useQuery,
  useMutation,
} from "@tanstack/react-query";
import { useMemo, useSyncExternalStore, useRef, useLayoutEffect } from "react";

export const getAgendaThreads = (
  messages: readonly MessageListItem[],
  canReply: boolean,
  scheduledReplies: ReadonlySet<string>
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
      message.threadLatestMessageId === message.id &&
      !scheduledReplies.has(message.id) &&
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

export type ReplyStatus = {
  pending: boolean;
  failed: boolean;
  messageIds: ReadonlySet<string>;
  retry: () => Promise<void>;
};

export const useTodayReplies = ({
  mailboxId,
  canReply,
  demo,
  today,
}: {
  mailboxId: string | null;
  canReply: boolean;
  demo: boolean;
  today: boolean;
}) => {
  const client = useQueryClient();
  const inbox = useMemo(() => {
    const key = getMessagesQueryKey(mailboxId ?? "", "inbox");
    const hash = hashKey(key);
    return {
      getSnapshot: () =>
        mailboxId && canReply
          ? client.getQueryState<MessagesQueryData>(key)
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
  const inboxState = useSyncExternalStore(
    inbox.subscribe,
    inbox.getSnapshot,
    inbox.getSnapshot
  );
  const data = inboxState?.status === "success" ? inboxState.data : undefined;
  const enabled =
    !!mailboxId &&
    canReply &&
    !demo &&
    !isSandboxMailboxId(mailboxId) &&
    !isOrganizationApiMailboxId(mailboxId) &&
    (today || data?.pages.some((page) => page.messages.length > 0) === true);
  const scheduled = useQuery({
    ...orpc.scheduledSends.list.queryOptions({
      input: { mailboxId: mailboxId ?? "" },
    }),
    enabled,
    staleTime: GMAIL_QUERY_STALE_TIME_MS,
  });
  const rows = enabled ? scheduled.data : undefined;
  const messageIds = useMemo(
    () =>
      new Set(
        rows?.flatMap((row) =>
          row.mailboxId === mailboxId &&
          row.replySourceMessageId &&
          (row.status === "preparing" ||
            row.status === "scheduled" ||
            row.status === "sending" ||
            row.status === "uncertain")
            ? [row.replySourceMessageId]
            : []
        )
      ),
    [rows, mailboxId]
  );

  const refresh = useMutation({
    mutationFn: async (owner: string) => {
      const queries = getCachedMessagesQueries(client, owner).filter(
        ({ mailbox, queryKey, searchQuery }) =>
          mailbox === "inbox" &&
          (!searchQuery ||
            client
              .getQueryCache()
              .find({ exact: true, queryKey })
              ?.isActive() === true)
      );
      await Promise.all(
        queries.map(async ({ searchQuery }) => {
          await refreshLoadedMessagesPages(
            client,
            owner,
            "inbox",
            searchQuery,
            {
              preserveUnrefreshedPages: false,
              prioritizeOverLiveSync: true,
            }
          );
        })
      );
    },
    onError: (error) => {
      reportActionError(error, { boundary: "agenda-scheduled-reply-refresh" });
    },
  });
  const previous = useRef(rows);
  const { mutate } = refresh;
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = rows;
    if (!mailboxId || !rows || !prior || rows === prior) {
      return;
    }
    const listed = new Set(rows.map(({ id }) => id));
    if (
      prior.some(
        (row) =>
          row.mailboxId === mailboxId &&
          !!row.replySourceMessageId &&
          row.status !== "cancelled" &&
          row.status !== "failed" &&
          !listed.has(row.id)
      )
    ) {
      mutate(mailboxId);
    }
  }, [mailboxId, rows, mutate]);
  const refreshingInbox = refresh.variables === mailboxId;
  const failed =
    enabled && (scheduled.isError || (refreshingInbox && refresh.isError));
  const pending =
    enabled &&
    !failed &&
    (scheduled.isPending ||
      (scheduled.isFetching && scheduled.isStale) ||
      (refreshingInbox && refresh.isPending));
  const replyStatus: ReplyStatus = {
    failed,
    messageIds,
    pending,
    retry: async () => {
      if (enabled && mailboxId) {
        if (scheduled.isError) {
          await scheduled.refetch({ throwOnError: true });
        }
        if (refreshingInbox && refresh.isError) {
          await refresh.mutateAsync(mailboxId);
        }
      }
    },
  };
  const todayCount = useMemo(() => {
    const threads = getAgendaThreads(
      data?.pages.flatMap((page) => page.messages) ?? [],
      true,
      messageIds
    );
    const count = threads.filter((row) => row.priority).length;
    const completeActivity = threads.every(
      ({ thread }) => !!thread.anchorMessage.threadLatestMessageId
    );
    return count > 0 &&
      !pending &&
      !failed &&
      completeActivity &&
      !data?.pages[0]?.refreshing
      ? `${count}${data?.pages.at(-1)?.nextPageToken ? "+" : ""}`
      : undefined;
  }, [data, failed, messageIds, pending]);
  return { replyStatus, todayCount };
};

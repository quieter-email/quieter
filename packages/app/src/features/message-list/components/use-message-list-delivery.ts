"use client";

import { getAggregateDeliveryStatusFromStatuses } from "@quieter/app/features/message-delivery/domain/delivery-status";
import { getMessageListDeliveryOptions } from "@quieter/app/features/message-delivery/domain/message-delivery-query";
import { supportsMessageDelivery } from "@quieter/app/features/message-delivery/domain/message-delivery-support";
import type { MessageListProps } from "@quieter/app/features/message-list/components/message-list-types";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import type { VirtualItem, Virtualizer } from "@tanstack/react-virtual";
import { useCallback, useMemo } from "react";

export const MESSAGE_LIST_PREFETCH_VIEWPORTS = 2;

export type MessageListScrollAnchor = Pick<VirtualItem, "index" | "key"> & {
  offsetWithinRow: number;
};

export const getMessageListScrollAnchor = (
  element: HTMLDivElement,
  virtualizer: Virtualizer<HTMLDivElement, HTMLLIElement>,
  paddingTop: number,
  scrollOffset = element.scrollTop
): MessageListScrollAnchor | null => {
  const offset = scrollOffset - paddingTop;
  const anchor = virtualizer.getVirtualItemForOffset(offset);
  return anchor && anchor.start <= offset
    ? {
        index: anchor.index,
        key: anchor.key,
        offsetWithinRow: offset - anchor.start,
      }
    : null;
};

export const loadMoreMessagesIfNeeded = ({
  element,
  hasNextPage,
  isError,
  isFetchingNextPage,
  isPending,
  onLoadMore,
}: {
  element: HTMLDivElement | null;
  hasNextPage: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isPending: boolean;
  onLoadMore: () => void;
}) => {
  if (
    !element ||
    element.clientHeight <= 0 ||
    !hasNextPage ||
    isFetchingNextPage ||
    isPending ||
    isError
  ) {
    return;
  }

  const distanceToBottom =
    element.scrollHeight - (element.scrollTop + element.clientHeight);
  if (
    distanceToBottom <=
    Math.max(element.clientHeight * MESSAGE_LIST_PREFETCH_VIEWPORTS, 400)
  ) {
    onLoadMore();
  }
};

export const getEmptyMessageLabel = (
  activeMailbox: MessageListProps["activeMailbox"],
  searchQuery: string
) => {
  if (activeMailbox === "drafts") {
    return searchQuery ? "No drafts found." : "No drafts.";
  }
  if (searchQuery) {
    return "No messages found.";
  }
  return "No messages.";
};

export const resolveThreadMailboxContext = (
  thread: ThreadListEntry | undefined,
  mailboxContextsByThreadId: MessageListProps["mailboxContextsByThreadId"]
) => {
  if (thread === undefined) {
    return { context: undefined, visible: false };
  }
  const context = mailboxContextsByThreadId?.get(thread.threadId);
  return {
    context,
    visible: !(mailboxContextsByThreadId && !context),
  };
};

export const useMessageListDeliveryStatuses = ({
  mailboxContextsByThreadId,
  mailboxId,
  mailboxProvider,
  threadedMessages,
}: {
  mailboxContextsByThreadId: MessageListProps["mailboxContextsByThreadId"];
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  threadedMessages: readonly ThreadListEntry[];
}) => {
  const deliveryBuckets = useMemo(() => {
    const buckets = new Map<
      string,
      { messageIds: string[]; uiIdByOriginalId: Map<string, string> }
    >();
    for (const thread of threadedMessages) {
      const { context, visible } = resolveThreadMailboxContext(
        thread,
        mailboxContextsByThreadId
      );
      if (!visible) {
        continue;
      }
      const sourceMailboxId = context?.mailboxId ?? mailboxId;
      const sourceProvider = context?.mailboxProvider ?? mailboxProvider;
      if (
        sourceProvider === "gmail" ||
        !supportsMessageDelivery({
          mailboxId: sourceMailboxId,
          mailboxProvider: sourceProvider,
          message: thread.anchorMessage,
        })
      ) {
        continue;
      }
      const originalMessageId =
        context?.originalMessageIds.get(thread.anchorMessage.id) ??
        thread.anchorMessage.id;
      const bucket = buckets.get(sourceMailboxId) ?? {
        messageIds: [],
        uiIdByOriginalId: new Map<string, string>(),
      };
      bucket.messageIds.push(originalMessageId);
      bucket.uiIdByOriginalId.set(originalMessageId, thread.anchorMessage.id);
      buckets.set(sourceMailboxId, bucket);
    }
    return [...buckets].map(([bucketMailboxId, bucket]) => ({
      mailboxId: bucketMailboxId,
      ...bucket,
    }));
  }, [threadedMessages, mailboxContextsByThreadId, mailboxId, mailboxProvider]);

  const combineDeliveryStatuses = useCallback(
    (
      deliveryQueries: UseQueryResult<
        Record<
          string,
          Parameters<typeof getAggregateDeliveryStatusFromStatuses>[0]
        >
      >[]
    ) => {
      const statuses = new Map<
        string,
        ReturnType<typeof getAggregateDeliveryStatusFromStatuses>
      >();
      for (const [index, query] of deliveryQueries.entries()) {
        const bucket = deliveryBuckets[index];
        if (bucket === undefined) {
          continue;
        }
        for (const [originalId, messageStatuses] of Object.entries(
          query.data ?? {}
        )) {
          const uiMessageId = bucket.uiIdByOriginalId.get(originalId);
          if (uiMessageId) {
            statuses.set(
              uiMessageId,
              getAggregateDeliveryStatusFromStatuses(messageStatuses)
            );
          }
        }
      }
      return statuses;
    },
    [deliveryBuckets]
  );

  return useQueries({
    combine: combineDeliveryStatuses,
    queries: deliveryBuckets.map((bucket) =>
      getMessageListDeliveryOptions({
        enabled: bucket.messageIds.length > 0,
        mailboxId: bucket.mailboxId,
        messageIds: bucket.messageIds,
      })
    ),
  });
};

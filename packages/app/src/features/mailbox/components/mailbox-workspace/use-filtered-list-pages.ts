"use client";

import type {
  ListMessagesPageResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import { isMessageInMailbox } from "@quieter/app/lib/mail";
import {
  getMessageSortTimestamp,
  mergeMessagePreservingLoadedDetails,
} from "@quieter/app/lib/mail/inbox-query/data";
import type { ListMessageUpdates } from "@quieter/app/lib/mail/inbox-query/data";
import { getListMessageUpdatesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import type { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { findMessagesInCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getSandboxThread } from "@quieter/app/lib/mail/thread-query";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query-keys";
import type { QueryClient } from "@tanstack/react-query";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

const EMPTY_UPDATES: ListMessageUpdates = new Map();

type FilteredListVisit = {
  scopeKey: string;
  current: ListMessagesPageResult[] | undefined;
  visible: ListMessagesPageResult[] | undefined;
};

const retainMissingThreads = (
  pages: ListMessagesPageResult[],
  previousPages: ListMessagesPageResult[] | undefined
): ListMessagesPageResult[] => {
  const currentThreads = new Set(
    pages.flatMap((page) => page.messages.map((message) => message.threadId))
  );
  const previous = previousPages?.flatMap((page) => page.messages) ?? [];
  const beforeThread = new Map<string | null, MessageListItem[]>();
  let nextThreadId: string | null = null;
  let lastSharedThread: string | null = null;
  for (const message of previous.toReversed()) {
    if (currentThreads.has(message.threadId)) {
      nextThreadId = message.threadId;
      lastSharedThread ??= nextThreadId;
      continue;
    }
    if (message.draftId || isMessageInMailbox(message, "drafts")) {
      continue;
    }
    const group = beforeThread.get(nextThreadId) ?? [];
    group.push(message);
    beforeThread.set(nextThreadId, group);
  }
  if (beforeThread.size === 0) {
    return pages;
  }

  const tail = beforeThread.get(null)?.toReversed() ?? [];
  if (lastSharedThread === null) {
    return [
      {
        messages: [...tail, ...pages.flatMap((page) => page.messages)].toSorted(
          (left, right) =>
            getMessageSortTimestamp(right) - getMessageSortTimestamp(left)
        ),
      },
    ];
  }
  const result = pages.map((page) => ({
    ...page,
    messages: page.messages.flatMap((message) => {
      const group = beforeThread.get(message.threadId);
      beforeThread.delete(message.threadId);
      const rows = group ? [...group.toReversed(), message] : [message];
      if (message.threadId === lastSharedThread && tail.length > 0) {
        rows.push(...tail.splice(0));
      }
      return rows;
    }),
  }));
  return result;
};

export const useFilteredListPages = ({
  isRefreshing,
  pages,
  queryClient,
  queryKey,
  scopeKey,
  selectedThreadMessages,
}: {
  isRefreshing: boolean;
  pages: ListMessagesPageResult[] | undefined;
  queryClient: QueryClient;
  queryKey: ReturnType<typeof getMessagesQueryKey>;
  scopeKey: string;
  selectedThreadMessages: MessageListItem[] | undefined;
}) => {
  const [, mailboxId, category, search] = queryKey;
  const enabled =
    category !== "drafts" &&
    (search !== "" ||
      category === "important" ||
      category === "later" ||
      category === "unread");
  const { data: updates } = useQuery({
    gcTime: 0,
    initialData: EMPTY_UPDATES,
    queryFn: skipToken,
    queryKey: getListMessageUpdatesQueryKey(mailboxId),
    subscribed: enabled,
  });
  const [visit, setVisit] = useState<FilteredListVisit>(() => ({
    current: undefined,
    scopeKey,
    visible: undefined,
  }));
  const current =
    enabled &&
    ((visit.scopeKey === scopeKey && visit.visible !== undefined) ||
      !isRefreshing)
      ? pages
      : undefined;
  if (visit.scopeKey !== scopeKey) {
    setVisit({
      current,
      scopeKey,
      visible: current,
    });
  } else if (visit.current !== current) {
    setVisit({
      current,
      scopeKey,
      visible: current
        ? retainMissingThreads(current, visit.visible)
        : visit.visible,
    });
  }

  const { current: matchingPages, visible } = visit;
  const filteredPages = useMemo(() => {
    if (!visible || matchingPages === visible) {
      return visible;
    }
    const currentThreads = new Set(
      matchingPages?.flatMap((page) => page.messages.map((row) => row.threadId))
    );
    const retainedIds = new Set(
      visible.flatMap((page) =>
        page.messages
          .filter((row) => !currentThreads.has(row.threadId))
          .map((row) => row.id)
      )
    );
    const cachedRows = new Map(
      findMessagesInCachedMailboxQueries(queryClient, mailboxId, (row) =>
        retainedIds.has(row.id)
      ).map((row) => [row.id, row])
    );
    const selectionRows = new Map(
      selectedThreadMessages?.map((row) => [row.id, row])
    );
    return visible.map((page) => ({
      ...page,
      messages: page.messages.map((row) => {
        if (!retainedIds.has(row.id)) {
          return row;
        }
        const thread = queryClient.getQueryData<ThreadMessagesResult>(
          getThreadQueryKey(mailboxId, row.threadId)
        );
        const sandboxThread = getSandboxThread(mailboxId, row.threadId);
        const latest =
          sandboxThread?.messages.find((message) => message.id === row.id) ??
          updates?.get(row.id) ??
          selectionRows.get(row.id) ??
          cachedRows.get(row.id) ??
          thread?.messages.find((message) => message.id === row.id);
        return latest ? mergeMessagePreservingLoadedDetails(row, latest) : row;
      }),
    }));
  }, [
    mailboxId,
    matchingPages,
    queryClient,
    selectedThreadMessages,
    updates,
    visible,
  ]);

  return {
    filteredPages,
    retainsFilteredRows: enabled,
  };
};

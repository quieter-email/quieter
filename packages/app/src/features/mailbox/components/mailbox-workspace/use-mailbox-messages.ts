"use client";

import type {
  ListMessagesPageResult,
  MailboxCategory,
} from "@quieter/app/lib/mail";
import {
  getLiveSyncQueryKey,
  getMessagesQueryKey,
  liveSyncQueryOptions,
  messagesQueryOptions,
  refreshLoadedMessagesPages,
  syncMessages,
} from "@quieter/app/lib/mail/inbox-query/index";
import { getProvisionalMessagesData } from "@quieter/app/lib/mail/inbox-query/provisional";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import type { MailListCategory } from "@quieter/mail/data-plane";
import { getMailConversationFolder } from "@quieter/mail/messages";
import type { RouterOutputs } from "@quieter/orpc";
import { isMailboxScopeRepairRequiredError } from "@quieter/orpc-client/client-errors";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type UseMailboxMessagesOptions = {
  activeMailbox: MailboxCategory;
  isDemoMode: boolean;
  isManagedDemoMode: boolean;
  listCategory: MailListCategory;
  mailboxProvider: "api" | "gmail" | "managed";
  messageId?: string;
  threadId?: string;
  queryClient: QueryClient;
  searchQuery: string;
  selectedMailboxId: string | null;
};

const EMPTY_MESSAGE_PAGES: ListMessagesPageResult[] = [];

const hasLoadedMessagePages = (
  data: { pages: readonly unknown[] } | undefined
) => data !== undefined && data.pages.length > 0;

const getCachedSelectedMessage = (
  activeMailbox: MailboxCategory,
  messageId: string | undefined,
  messages: readonly ListMessagesPageResult[]
) =>
  activeMailbox !== "drafts" && messageId
    ? messages
        .flatMap((page) => page.messages)
        .find((message) => message.id === messageId)
    : undefined;

const shouldLoadSelectedThread = ({
  activeMailbox,
  cachedSelectedMessage,
  messageId,
  selectedMailboxId,
  threadId,
}: {
  activeMailbox: MailboxCategory;
  cachedSelectedMessage: ListMessagesPageResult["messages"][number] | undefined;
  messageId: string | undefined;
  selectedMailboxId: string | null;
  threadId: string | undefined;
}) =>
  activeMailbox !== "drafts" &&
  !!selectedMailboxId &&
  !!messageId &&
  !!threadId &&
  cachedSelectedMessage === undefined;

const getSelectedMessage = ({
  activeMailbox,
  cachedSelectedMessage,
  messageId,
  selectedThreadData,
}: {
  activeMailbox: MailboxCategory;
  cachedSelectedMessage: ListMessagesPageResult["messages"][number] | undefined;
  messageId: string | undefined;
  selectedThreadData:
    | { messages: ListMessagesPageResult["messages"][number][] }
    | undefined;
}) => {
  const members = selectedThreadData?.messages;
  const folder =
    activeMailbox === "spam" || activeMailbox === "trash"
      ? activeMailbox
      : "active";
  return (
    cachedSelectedMessage ??
    members?.find((message) => message.id === messageId) ??
    members?.findLast(
      (message) => getMailConversationFolder(message) === folder
    ) ??
    members?.findLast(
      (message) => getMailConversationFolder(message) !== undefined
    ) ??
    null
  );
};

type MailboxesQueryData = RouterOutputs["mail"]["listMailboxes"];

export const markMailboxNeedsReconnectInCache = (
  queryClient: QueryClient,
  error: unknown
) => {
  if (!isMailboxScopeRepairRequiredError(error)) {
    return;
  }

  const queryKey = getMailboxesQueryKey();
  const { mailboxId } = error.data;
  queryClient.setQueryData<MailboxesQueryData>(queryKey, (data) => {
    if (!data) {
      return data;
    }

    let didUpdate = false;
    const groups = data.groups.map((group) => {
      let didUpdateGroup = false;
      const mailboxes = group.mailboxes.map((mailbox) => {
        if (
          mailbox.id !== mailboxId ||
          mailbox.connectionStatus === "needs_reconnect"
        ) {
          return mailbox;
        }

        didUpdate = true;
        didUpdateGroup = true;
        return { ...mailbox, connectionStatus: "needs_reconnect" as const };
      });

      return didUpdateGroup ? { ...group, mailboxes } : group;
    });

    return didUpdate ? { ...data, groups } : data;
  });
  void queryClient.invalidateQueries({ queryKey });
};

export const useMailboxMessages = ({
  activeMailbox,
  isDemoMode,
  isManagedDemoMode,
  listCategory,
  mailboxProvider,
  messageId,
  threadId,
  queryClient,
  searchQuery,
  selectedMailboxId,
}: UseMailboxMessagesOptions) => {
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const isFetchingNextPageRef = useRef(false);
  const normalizedQuery = searchQuery.trim();
  const ownsLiveSync =
    !!selectedMailboxId &&
    !isDemoMode &&
    !isManagedDemoMode &&
    activeMailbox !== "drafts" &&
    normalizedQuery.length === 0 &&
    mailboxProvider !== "api";
  const provisionalData = useMemo(
    () =>
      getProvisionalMessagesData(
        queryClient,
        selectedMailboxId ?? "",
        listCategory,
        normalizedQuery
      ),
    [listCategory, normalizedQuery, queryClient, selectedMailboxId]
  );
  const {
    data: messagesData,
    error: messagesError,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    isPending,
    isPlaceholderData,
    isRefetching,
  } = useInfiniteQuery({
    ...messagesQueryOptions(
      selectedMailboxId ?? "",
      listCategory,
      normalizedQuery,
      !!selectedMailboxId,
      ownsLiveSync
    ),
    ...(provisionalData === undefined
      ? {}
      : { placeholderData: provisionalData }),
  });
  const messages = messagesData?.pages ?? EMPTY_MESSAGE_PAGES;
  const hasLoadedMessages = hasLoadedMessagePages(messagesData);
  const isLiveSyncEnabled =
    ownsLiveSync &&
    hasLoadedMessages &&
    !isManualRefreshing &&
    !isPlaceholderData;
  const { error: syncError, isFetching: isSyncFetching } = useQuery(
    liveSyncQueryOptions(
      queryClient,
      selectedMailboxId ?? "",
      listCategory,
      normalizedQuery,
      isLiveSyncEnabled
    )
  );

  const flattenedMessages = useMemo(
    () => messages.flatMap((page) => page.messages),
    [messages]
  );
  const cachedSelectedMessage = getCachedSelectedMessage(
    activeMailbox,
    messageId,
    messages
  );
  const shouldLoadThread = shouldLoadSelectedThread({
    activeMailbox,
    cachedSelectedMessage,
    messageId,
    selectedMailboxId,
    threadId,
  });
  const {
    data: selectedThreadData,
    error: selectedThreadError,
    isPending: isSelectedThreadPending,
    refetch: refreshSelectedThread,
  } = useQuery(
    getThreadWithDetailsOptions(
      selectedMailboxId ?? "",
      threadId ?? "",
      shouldLoadThread
    )
  );

  useEffect(() => {
    const reconnectError = [messagesError, syncError, selectedThreadError].find(
      isMailboxScopeRepairRequiredError
    );
    markMailboxNeedsReconnectInCache(queryClient, reconnectError);
  }, [messagesError, queryClient, selectedThreadError, syncError]);

  const refreshMessages = useCallback(async () => {
    if (!selectedMailboxId) {
      return;
    }

    const liveSyncQueryKey = getLiveSyncQueryKey(
      selectedMailboxId,
      listCategory,
      normalizedQuery
    );
    const messagesQueryKey = getMessagesQueryKey(
      selectedMailboxId,
      listCategory,
      normalizedQuery
    );

    setIsManualRefreshing(true);
    try {
      await queryClient.cancelQueries({ queryKey: liveSyncQueryKey });
      await queryClient.cancelQueries({ queryKey: messagesQueryKey });
      if (
        normalizedQuery.length === 0 &&
        (activeMailbox === "important" || activeMailbox === "unread")
      ) {
        await refreshLoadedMessagesPages(
          queryClient,
          selectedMailboxId,
          listCategory,
          normalizedQuery,
          {
            preserveUnrefreshedPages: false,
            prioritizeOverLiveSync: true,
            refreshThreads: true,
          }
        );
      } else {
        await syncMessages(
          queryClient,
          selectedMailboxId,
          listCategory,
          normalizedQuery
        );
      }
    } catch (error) {
      markMailboxNeedsReconnectInCache(queryClient, error);
      throw error instanceof Error
        ? error
        : new Error("Mailbox synchronization failed.", { cause: error });
    } finally {
      setIsManualRefreshing(false);
    }
  }, [
    activeMailbox,
    listCategory,
    normalizedQuery,
    queryClient,
    selectedMailboxId,
  ]);

  const refreshSearchResultsIfNeeded = useCallback(async () => {
    if (!selectedMailboxId || normalizedQuery.length === 0) {
      return;
    }
    await refreshLoadedMessagesPages(
      queryClient,
      selectedMailboxId,
      listCategory,
      normalizedQuery
    );
  }, [listCategory, normalizedQuery, queryClient, selectedMailboxId]);

  const selectedMessage = getSelectedMessage({
    activeMailbox,
    cachedSelectedMessage,
    messageId,
    selectedThreadData,
  });

  const isRefreshing =
    isManualRefreshing ||
    isPlaceholderData ||
    isSyncFetching ||
    (isRefetching && !isFetchingNextPage);
  const isLoadingEmptyMessages = !hasLoadedMessages && isPending;

  const loadMoreMessages = useCallback(() => {
    if (
      isFetchingNextPageRef.current ||
      !hasNextPage ||
      isFetchingNextPage ||
      isPending ||
      isError
    ) {
      return;
    }

    isFetchingNextPageRef.current = true;
    void (async () => {
      try {
        await fetchNextPage();
      } finally {
        isFetchingNextPageRef.current = false;
      }
    })();
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage, isPending]);

  const listState = useMemo(
    () => ({
      error: messagesError ?? null,
      hasNextPage,
      isError,
      isFetchingNextPage,
      isPending,
      isRefreshing,
      messages,
    }),
    [
      hasNextPage,
      isError,
      isFetchingNextPage,
      isPending,
      isRefreshing,
      messages,
      messagesError,
    ]
  );

  return {
    fetchNextPage,
    flattenedMessages,
    hasMessagePages:
      messagesData !== undefined && messagesData.pages.length > 0,
    isLoadingEmptyMessages,
    isPlaceholderData,
    isRefreshing,
    listState,
    loadMoreMessages,
    messagesPending: isPending || (shouldLoadThread && isSelectedThreadPending),
    refreshMessages,
    refreshSearchResultsIfNeeded,
    refreshSelectedThread,
    selectedMessage,
    selectedThreadError,
    selectedThreadMessages: selectedThreadData?.messages,
    syncError,
  };
};

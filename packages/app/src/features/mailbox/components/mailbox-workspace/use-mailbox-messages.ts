"use client";

import { getMailPageBoundary } from "@quieter/app/features/mailbox/domain/unified-inbox";
import type {
  ListMessagesPageResult,
  MailboxCategory,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { getMessageSortTimestamp } from "@quieter/app/lib/mail/inbox-query/data";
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
  includeSent: boolean;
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

const useMailboxPages = ({
  isManualRefreshing,
  listCategory,
  normalizedQuery,
  ownsLiveSync,
  queryClient,
  selectedMailboxId,
}: Pick<
  UseMailboxMessagesOptions,
  "listCategory" | "queryClient" | "selectedMailboxId"
> & {
  isManualRefreshing: boolean;
  normalizedQuery: string;
  ownsLiveSync: boolean;
}) => {
  const provisionalData = useMemo(
    () =>
      selectedMailboxId
        ? getProvisionalMessagesData(
            queryClient,
            selectedMailboxId,
            listCategory,
            normalizedQuery
          )
        : undefined,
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
    subscribed: !!selectedMailboxId,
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
  const { error: syncError, isFetching: isSyncFetching } = useQuery({
    ...liveSyncQueryOptions(
      queryClient,
      selectedMailboxId ?? "",
      listCategory,
      normalizedQuery,
      isLiveSyncEnabled
    ),
    subscribed: !!selectedMailboxId,
  });

  const isRefreshing =
    isPlaceholderData ||
    isSyncFetching ||
    (isRefetching && !isFetchingNextPage);
  return useMemo(
    () => ({
      fetchNextPage,
      hasLoadedMessages,
      hasNextPage,
      isError,
      isFetchingNextPage,
      isPending,
      isPlaceholderData,
      isRefreshing,
      messages,
      messagesError,
      syncError,
    }),
    [
      fetchNextPage,
      hasLoadedMessages,
      hasNextPage,
      isError,
      isFetchingNextPage,
      isPending,
      isPlaceholderData,
      isRefreshing,
      messages,
      messagesError,
      syncError,
    ]
  );
};

export const useMailboxMessages = ({
  activeMailbox,
  includeSent,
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
  const normalizedQuery = searchQuery.trim();
  const ownsLiveSync =
    !!selectedMailboxId &&
    !isDemoMode &&
    !isManagedDemoMode &&
    activeMailbox !== "drafts" &&
    normalizedQuery.length === 0 &&
    mailboxProvider !== "api";
  const primary = useMailboxPages({
    isManualRefreshing,
    listCategory,
    normalizedQuery,
    ownsLiveSync,
    queryClient,
    selectedMailboxId,
  });
  const sentPages = useMailboxPages({
    isManualRefreshing,
    listCategory: "sent",
    normalizedQuery: "",
    ownsLiveSync: includeSent && ownsLiveSync,
    queryClient,
    selectedMailboxId: includeSent ? selectedMailboxId : null,
  });
  const sent = includeSent ? sentPages : null;
  const combined = useMemo(() => {
    if (!sent) {
      return null;
    }
    const sources = [primary, sent].map((source) => ({
      fetchNextPage: source.fetchNextPage,
      hasNextPage: source.hasNextPage,
      messages: source.messages.flatMap((page) => page.messages),
    }));
    const { blockingSources, safeOldestTimestamp } =
      getMailPageBoundary(sources);
    const byId = new Map<string, MessageListItem>();
    for (const source of sources) {
      for (const message of source.messages) {
        const timestamp = getMessageSortTimestamp(message);
        if (timestamp === 0 || timestamp >= safeOldestTimestamp) {
          byId.set(message.id, message);
        }
      }
    }
    const rows = [...byId.values()].toSorted(
      (left, right) =>
        getMessageSortTimestamp(right) - getMessageSortTimestamp(left)
    );
    return { blockingSources, pages: [{ messages: rows }] };
  }, [primary, sent]);
  const messages = combined?.pages ?? primary.messages;
  const messagesError = primary.messagesError ?? sent?.messagesError ?? null;
  const syncError = primary.syncError ?? sent?.syncError ?? null;
  const hasLoadedMessages =
    primary.hasLoadedMessages || sent?.hasLoadedMessages === true;
  const isPending = primary.isPending || sent?.isPending === true;
  const isPlaceholderData =
    primary.isPlaceholderData || sent?.isPlaceholderData === true;
  const hasNextPage = primary.hasNextPage || sent?.hasNextPage === true;
  const isFetchingNextPage =
    primary.isFetchingNextPage || sent?.isFetchingNextPage === true;
  const isError = primary.isError || sent?.isError === true;
  const isRefreshing =
    isManualRefreshing || primary.isRefreshing || sent?.isRefreshing === true;
  const fetchNextPage = useCallback(async () => {
    if (!combined) {
      return await primary.fetchNextPage();
    }
    const pages = await Promise.all(
      combined.blockingSources.map(
        async (source) => await source.fetchNextPage()
      )
    );
    return {
      error:
        pages.find((page) => page.error !== null && page.error !== undefined)
          ?.error ?? null,
    };
  }, [combined, primary]);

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

    const refresh = async (category: MailListCategory) => {
      const liveSyncQueryKey = getLiveSyncQueryKey(
        selectedMailboxId,
        category,
        normalizedQuery
      );
      const messagesQueryKey = getMessagesQueryKey(
        selectedMailboxId,
        category,
        normalizedQuery
      );

      await queryClient.cancelQueries({ queryKey: liveSyncQueryKey });
      await queryClient.cancelQueries({ queryKey: messagesQueryKey });
      if (
        normalizedQuery.length === 0 &&
        (activeMailbox === "important" || activeMailbox === "unread")
      ) {
        await refreshLoadedMessagesPages(
          queryClient,
          selectedMailboxId,
          category,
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
          category,
          normalizedQuery
        );
      }
    };
    setIsManualRefreshing(true);
    try {
      await Promise.all(
        includeSent
          ? [refresh(listCategory), refresh("sent")]
          : [refresh(listCategory)]
      );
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
    includeSent,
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

  const isLoadingEmptyMessages = !hasLoadedMessages && isPending;

  // A fast page can render before the previous fetch promise settles. Only
  // deduplicate requests for the same pages, not requests for the next page.
  const loadingPages = useRef<typeof messages | null>(null);
  const loadMoreMessages = useCallback(() => {
    if (
      loadingPages.current === messages ||
      !hasNextPage ||
      isFetchingNextPage ||
      isPending ||
      isError
    ) {
      return;
    }

    loadingPages.current = messages;
    void (async () => {
      try {
        await fetchNextPage();
      } finally {
        if (loadingPages.current === messages) {
          loadingPages.current = null;
        }
      }
    })();
  }, [
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    isPending,
    messages,
  ]);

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
    hasMessagePages: hasLoadedMessages,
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

"use client";

import { resolveMailboxActions } from "@quieter/app/features/mailbox/components/mailbox-workspace/resolve-mailbox-actions";
import {
  captureListMessage,
  retainSelectedMessageInList,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/retained-list-message";
import type { RetainedListMessage } from "@quieter/app/features/mailbox/components/mailbox-workspace/retained-list-message";
import { useFilteredListPages } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-filtered-list-pages";
import { useMailboxMessages } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-messages";
import { useMailboxPendingActions } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-pending-actions";
import { useMailListScope } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { rememberRequestedUnsubscribe } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getMailboxThreadQueriesKey } from "@quieter/app/lib/mail/thread-query-keys";
import { orpc } from "@quieter/app/lib/orpc";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";

type ListSelection = {
  scopeKey: string;
  observedMessageId: string | null;
  retainedMessage: RetainedListMessage | null;
  restoreSelection: boolean;
};

export const useMailboxListController = ({
  activeMailbox,
  inboxOnly = false,
  isDemoMode,
  isManagedDemoMode,
  mailboxId,
  mailboxProvider,
  messageId,
  searchQuery,
  selectionScopeKey,
  threadId,
}: {
  activeMailbox: MailboxCategory;
  inboxOnly?: boolean;
  isDemoMode: boolean;
  isManagedDemoMode: boolean;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  messageId: string | null;
  searchQuery: string;
  selectionScopeKey?: string;
  threadId: string | null;
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const normalizedSearchQuery = searchQuery.trim();
  const routeScope = useMailListScope(
    activeMailbox,
    normalizedSearchQuery,
    mailboxProvider
  );
  const scope = inboxOnly ? "inbox" : routeScope.scope;
  const mixedScope = inboxOnly ? undefined : routeScope.mixedScope;
  const listCategory = scope === "inbox-and-sent" ? "inbox" : scope;
  const scopeKey = JSON.stringify([
    mailboxId,
    activeMailbox,
    scope,
    normalizedSearchQuery,
    selectionScopeKey,
  ]);
  const [selection, setSelection] = useState<ListSelection>({
    observedMessageId: messageId,
    restoreSelection: true,
    retainedMessage: null,
    scopeKey,
  });
  if (selection.scopeKey !== scopeKey) {
    setSelection({
      observedMessageId: messageId,
      restoreSelection: false,
      retainedMessage: null,
      scopeKey,
    });
  }
  useLayoutEffect(
    () =>
      router.subscribe("onResolved", ({ toLocation }) => {
        const search = mailboxSearchSchema.safeParse(toLocation.search);
        const matchesMailbox =
          search.success &&
          (search.data.mailboxId === undefined ||
            search.data.mailboxId === mailboxId);
        const selectedId = matchesMailbox
          ? (search.data.messageId ?? null)
          : null;
        setSelection((current) => {
          if (current.observedMessageId === selectedId) {
            return current;
          }
          return {
            ...current,
            observedMessageId: selectedId,
            restoreSelection: selectedId !== null,
            retainedMessage: null,
          };
        });
      }),
    [mailboxId, router]
  );

  const { isPlaceholderData, ...data } = useMailboxMessages({
    activeMailbox,
    includeSent: scope === "inbox-and-sent",
    isDemoMode,
    isManagedDemoMode,
    listCategory,
    mailboxProvider,
    messageId: messageId ?? undefined,
    queryClient,
    searchQuery: normalizedSearchQuery,
    selectedMailboxId: mailboxId,
    threadId: threadId ?? undefined,
  });
  const { refreshMessages: refreshNativeMessages } = data;
  const {
    isMessageActionPending,
    isThreadActionPending,
    pendingActions,
    setMessageActionsPending,
    setThreadActionsPending,
  } = useMailboxPendingActions();
  const { mutateAsync: unsubscribeFromMessage } = useMutation(
    orpc.mail.unsubscribeFromMessage.mutationOptions()
  );
  const mailboxActions = useMemo(
    () =>
      resolveMailboxActions({
        activeMailbox,
        isDemoMode,
        isManagedDemoMode,
        isMessageActionPending,
        isThreadActionPending,
        mailboxId,
        mailboxProvider,
        normalizedSearchQuery,
        queryClient,
        refreshSearchResultsIfNeeded: data.refreshSearchResultsIfNeeded,
        setMessageActionPending: (id, pending) => {
          setMessageActionsPending([id], pending);
        },
        setMessageActionsPending,
        setThreadActionPending: (id, pending) => {
          setThreadActionsPending([id], pending);
        },
        setThreadActionsPending,
        unsubscribeFromMessage: async (targetMessageId) => {
          try {
            const result = await unsubscribeFromMessage({
              mailboxId,
              messageId: targetMessageId,
            });
            await rememberRequestedUnsubscribe(
              queryClient,
              mailboxId,
              result.key,
              targetMessageId
            );
            setSelection((current) =>
              current.scopeKey === scopeKey &&
              (current.retainedMessage?.message.unsubscribeKey === result.key ||
                current.retainedMessage?.message.id === targetMessageId)
                ? {
                    ...current,
                    retainedMessage: {
                      ...current.retainedMessage,
                      message: {
                        ...current.retainedMessage.message,
                        unsubscribeKey: result.key,
                        unsubscribeStatus: "requested",
                      },
                    },
                  }
                : current
            );
            return result.newlyRequested;
          } catch (error) {
            await Promise.all([
              queryClient.invalidateQueries({
                queryKey: ["messages", mailboxId],
              }),
              queryClient.invalidateQueries({
                queryKey: getMailboxThreadQueriesKey(mailboxId),
              }),
            ]);
            throw error;
          }
        },
      }),
    [
      activeMailbox,
      data.refreshSearchResultsIfNeeded,
      isDemoMode,
      isManagedDemoMode,
      isMessageActionPending,
      isThreadActionPending,
      mailboxId,
      mailboxProvider,
      normalizedSearchQuery,
      queryClient,
      scopeKey,
      setMessageActionsPending,
      setThreadActionsPending,
      unsubscribeFromMessage,
    ]
  );
  const rawPages = data.listState.messages;
  const queryKey = useMemo(
    () => getMessagesQueryKey(mailboxId, listCategory, normalizedSearchQuery),
    [listCategory, mailboxId, normalizedSearchQuery]
  );
  const [refreshRevision, setRefreshRevision] = useState(0);
  const { filteredPages, retainsFilteredRows } = useFilteredListPages({
    isRefreshing: data.isRefreshing,
    pages:
      !inboxOnly && data.hasMessagePages && !isPlaceholderData
        ? rawPages
        : undefined,
    queryKey,
    scopeKey: JSON.stringify([scopeKey, refreshRevision]),
  });
  const displayPages = useMemo(() => {
    if (retainsFilteredRows) {
      return filteredPages ?? rawPages;
    }
    const restoreSelection =
      selection.restoreSelection || selection.observedMessageId !== messageId;
    const snapshot =
      (selection.retainedMessage?.message.id === messageId
        ? selection.retainedMessage
        : null) ??
      (restoreSelection && data.selectedMessage && messageId
        ? captureListMessage(
            [{ messages: [data.selectedMessage] }],
            scopeKey,
            messageId
          )
        : null);
    return retainSelectedMessageInList({
      activeMailbox,
      messageId,
      pages: rawPages,
      retainedMessage: snapshot,
      scopeKey,
      selectedMessage: data.selectedMessage,
      selectedThreadMessages: data.selectedThreadMessages,
    });
  }, [
    activeMailbox,
    data.selectedMessage,
    data.selectedThreadMessages,
    filteredPages,
    messageId,
    rawPages,
    retainsFilteredRows,
    scopeKey,
    selection,
  ]);
  const flattenedMessages = useMemo(
    () => displayPages.flatMap((page) => page.messages),
    [displayPages]
  );
  const activateListMessage = useCallback(
    (nextMessageId: string) => {
      if (retainsFilteredRows) {
        return;
      }
      setSelection((current) => ({
        ...current,
        observedMessageId: nextMessageId,
        restoreSelection: true,
        retainedMessage: captureListMessage(
          displayPages,
          scopeKey,
          nextMessageId
        ),
        scopeKey,
      }));
    },
    [displayPages, retainsFilteredRows, scopeKey]
  );
  const resetListSelection = useCallback(() => {
    setSelection((current) => ({
      ...current,
      observedMessageId: messageId,
      restoreSelection: false,
      retainedMessage: null,
    }));
  }, [messageId]);
  const refreshMessages = useCallback(async () => {
    resetListSelection();
    await refreshNativeMessages();
    setRefreshRevision((revision) => revision + 1);
  }, [refreshNativeMessages, resetListSelection]);

  return {
    ...data,
    activateListMessage,
    flattenedMessages,
    isPlaceholderData,
    listState: { ...data.listState, messages: displayPages },
    mailboxActions,
    mixedScope,
    paginationMessages: data.flattenedMessages,
    pendingActions,
    rawPages,
    refreshMessages,
    resetListSelection,
    retainedMessageId:
      retainsFilteredRows || displayPages === rawPages ? null : messageId,
  };
};

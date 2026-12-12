"use client";

import type { SemanticSearchState } from "@quieter/app/features/semantic-search/use-semantic-search";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { getMailConversationFolder } from "@quieter/mail/messages";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

import type { MessageListProps, ReaderNavigation } from "./message-list-types";
import { markOpenedThreadRead } from "./message-row-handlers";
import type { useMessageListSelection } from "./use-message-list-selection";

export const useReaderNavigation = ({
  activeThreadId,
  countKnown,
  props,
  related,
  selection,
  threadedMessages,
}: {
  activeThreadId: string | null;
  countKnown: boolean;
  props: MessageListProps;
  related: SemanticSearchState | null;
  selection: ReturnType<typeof useMessageListSelection>;
  threadedMessages: ThreadListEntry[];
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const openRelated = async (messageId: string, threadId: string) => {
    if (
      !(await props.onActivateMessage(messageId, threadId)) ||
      !props.mailboxActions.canMarkRead
    ) {
      return;
    }
    try {
      const { messages } = await queryClient.query({
        ...getThreadWithDetailsOptions(props.mailboxId, threadId),
        staleTime: "static",
      });
      const { search } = router.state.location;
      const message = messages.find((item) => item.id === messageId);
      if (
        !message ||
        search.mailboxId !== props.mailboxId ||
        search.messageId !== messageId ||
        search.threadId !== threadId
      ) {
        return;
      }
      const folder = getMailConversationFolder(message);
      const thread = buildThreadListEntries(
        messages.filter(
          (item) =>
            item.threadId === threadId &&
            getMailConversationFolder(item) === folder
        )
      ).at(0);
      if (thread) {
        await markOpenedThreadRead(thread, props.mailboxActions);
      }
    } catch (error) {
      toastError(error, { boundary: "related-message-read" });
    }
  };

  const openThread = async (thread: ThreadListEntry) => {
    if (
      props.activeMailbox !== "drafts" &&
      thread.anchorMessage.draftId === undefined
    ) {
      props.onKeyboardOpenMessage?.();
    }
    const actions = props.mailboxContextsByThreadId
      ? props.mailboxContextsByThreadId.get(thread.threadId)?.mailboxActions
      : props.mailboxActions;
    if (
      (await selection.openThread(thread)) &&
      actions &&
      selection.selectedThreadIds.size === 0
    ) {
      await markOpenedThreadRead(thread, actions);
    }
  };
  const results =
    related?.search.isFetching === true ? undefined : related?.search.data;
  const items = results?.items.filter((item) => item.kind === "mail");
  const entries = related ? (items ?? []) : threadedMessages;
  const index = entries.findIndex((entry) => entry.threadId === activeThreadId);
  const scope = JSON.stringify([
    selection.selectionIdentity.scopeKey,
    props.activeMessageId,
    activeThreadId,
  ]);
  const pendingNext = useRef<string | null>(null);
  const canLoad =
    !props.queueNavigation &&
    !related &&
    index !== -1 &&
    props.hasNextPage &&
    !props.isError;
  const next = index === -1 ? undefined : entries[index + 1];
  const previous = index > 0 ? entries.at(index - 1) : undefined;
  const continueNext = useEffectEvent(() => {
    if (pendingNext.current === null) {
      return;
    }
    if (
      pendingNext.current !== scope ||
      props.queueNavigation ||
      related ||
      index === -1
    ) {
      pendingNext.current = null;
      return;
    }
    if (props.isFetchingNextPage || props.isPending) {
      return;
    }
    if (next && "anchorMessage" in next) {
      pendingNext.current = null;
      void openThread(next);
    } else if (canLoad) {
      props.onLoadMore();
    } else {
      pendingNext.current = null;
    }
  });
  useEffect(() => {
    continueNext();
  }, [scope, canLoad, props.isFetchingNextPage, props.isPending, next]);

  const openEntry = (entry: NonNullable<typeof next>) => {
    pendingNext.current = null;
    if ("anchorMessage" in entry) {
      void openThread(entry);
    } else {
      props.onKeyboardOpenMessage?.();
      void openRelated(entry.messageId, entry.threadId);
    }
  };
  const totalKnown = related
    ? results?.coverage.complete === true && !results.truncated
    : countKnown;
  const openNext = () => {
    if (next) {
      openEntry(next);
      return;
    }
    if (pendingNext.current === scope) {
      return;
    }
    pendingNext.current = scope;
    if (!props.isFetchingNextPage && !props.isPending) {
      props.onLoadMore();
    }
  };
  const navigation: ReaderNavigation = props.queueNavigation ?? {
    onNext: next || canLoad ? openNext : undefined,
    onPrevious: previous
      ? () => {
          openEntry(previous);
        }
      : undefined,
    position: index === -1 ? undefined : index + 1,
    total: totalKnown ? entries.length : undefined,
  };
  return {
    navigation,
    openFocusedThread: () => {
      if (selection.focusedThread !== null) {
        void openThread(selection.focusedThread);
      }
    },
    openRelated,
  };
};

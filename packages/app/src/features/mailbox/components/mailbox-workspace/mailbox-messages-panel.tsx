"use client";

import { ORPCError } from "@orpc/client";
import { EmptyMessageState } from "@quieter/app/components/empty-message-state";
import type { ComposeSenderMailbox } from "@quieter/app/features/compose/components/compose-workspace";
import { buildComposeDraftFromSavedDraftMessage } from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { MailboxIdleState } from "@quieter/app/features/mailbox/components/mailbox-idle-state";
import { useMailboxListController } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-list-controller";
import {
  applyMailboxSearchPatch,
  getLabelSearchPatch,
  useMailboxBulkJobId,
  useMailboxMessageId,
  useMailboxSearchActions,
  useMailboxThreadId,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { useRecordRecentConversation } from "@quieter/app/features/mailbox/components/recent-conversations-provider";
import { MessageList } from "@quieter/app/features/message-list/components/message-list";
import { MessageDetail } from "@quieter/app/features/message-thread/components/message-detail";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { ReminderDueStrip } from "@quieter/app/features/reminders/reminder-due-strip";
import type { MailLayout } from "@quieter/app/features/settings/domain/mail-layout-setting";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { toast } from "@quieter/ui/toast";
import {
  workspaceGutterClassName,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useRouter } from "@tanstack/react-router";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";

import { markOpenedThreadRead } from "../../../message-list/components/message-row-handlers";
import type { MailReader } from "./use-mail-reading";

export const messagePanelsClassName = cn(
  workspaceGutterClassName,
  "absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden lg:grid lg:grid-cols-[min(23rem,44%)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]"
);

type MailboxMessagesPanelProps = {
  reader?: MailReader;
  searchHandle?: RefObject<(() => void) | null>;
  detailOnly?: boolean;
  headerAddon?: ReactNode;
  mailLayout: MailLayout;
  activeMailbox: MailboxCategory;
  currentUserEmail: string | null;
  focusOnOpen?: boolean;
  isDemoMode: boolean;
  isManagedDemoMode: boolean;
  mailboxId: string;
  mailboxProvider: "api" | "gmail" | "managed";
  onComposeDraftRequested: (draft: ComposeDraftState) => void;
  onFocusRequestComplete?: () => void;
  onManageSnippets: () => void;
  onOpenSidebar: () => void;
  onSearchQueryChange: (query: string) => void;
  persistComposeDrafts: boolean;
  searchQuery: string;
  senderMailbox?: ComposeSenderMailbox;
};

export const MailboxMessagesPanel = ({
  reader,
  searchHandle,
  detailOnly = false,
  headerAddon,
  mailLayout,
  activeMailbox,
  currentUserEmail,
  focusOnOpen,
  isDemoMode,
  isManagedDemoMode,
  mailboxId,
  mailboxProvider,
  onComposeDraftRequested,
  onFocusRequestComplete,
  onManageSnippets,
  onOpenSidebar,
  onSearchQueryChange,
  persistComposeDrafts,
  searchQuery,
  senderMailbox,
}: MailboxMessagesPanelProps) => {
  const recordOpened = useRecordRecentConversation();
  const onePanelDesktop =
    mailLayout === "one-panel" ||
    reader?.focused === true ||
    reader?.replyQueue === true ||
    reader?.proofOpen === true;
  const bulkJobId = useMailboxBulkJobId() ?? null;
  const messageId = useMailboxMessageId() ?? null;
  const threadId = useMailboxThreadId() ?? null;
  const setMailboxSearch = useMailboxSearchActions();
  const router = useRouter();
  const normalizedSearchQuery = searchQuery.trim();
  const isMessageRouteOpen =
    activeMailbox !== "drafts" && (messageId?.trim() ?? "") !== "";
  const [shouldFocusMessageView, setShouldFocusMessageView] = useState(false);
  const {
    activateListMessage,
    flattenedMessages,
    hasMessagePages,
    mixedScope,
    listState,
    loadMoreMessages,
    mailboxActions,
    messagesPending,
    pendingActions,
    refreshMessages,
    refreshSelectedThread,
    resetListSelection,
    selectedMessage,
    selectedThreadError,
  } = useMailboxListController({
    activeMailbox,
    isDemoMode,
    isManagedDemoMode,
    mailboxId,
    mailboxProvider,
    messageId,
    searchQuery: normalizedSearchQuery,
    threadId,
  });

  const threads = useMemo(
    () => buildThreadListEntries(flattenedMessages),
    [flattenedMessages]
  );
  const threadLoadFailed =
    selectedMessage === null &&
    (selectedThreadError !== null || (!messagesPending && listState.isError));
  useEffect(() => {
    if (
      isMessageRouteOpen &&
      selectedThreadError !== null &&
      selectedMessage === null
    ) {
      toastError(selectedThreadError, {
        boundary: "selected-conversation",
        fallback: "Could not open conversation. Please try again.",
      });
    }
  }, [isMessageRouteOpen, selectedMessage, selectedThreadError]);

  useEffect(() => {
    if (
      messageId !== null &&
      selectedThreadError === null &&
      selectedMessage !== null &&
      selectedMessage.id !== messageId
    ) {
      toast.info(
        "The linked message is unavailable. Showing the surviving conversation."
      );
      void setMailboxSearch(
        { messageId: selectedMessage.id, threadId: selectedMessage.threadId },
        { replace: true }
      );
    }
  }, [messageId, selectedMessage, selectedThreadError, setMailboxSearch]);

  const finishQueueEntry = async () => {
    const queue = reader?.queue;
    if (
      !queue ||
      !messageId ||
      router.state.location.search.messageId !== messageId
    ) {
      return;
    }
    const position = queue.findIndex(
      (entry) => entry.anchorMessage.id === messageId
    );
    const current = queue.at(position);
    if (!current || position === -1) {
      return;
    }
    const target =
      queue.at(position + 1) ?? (position > 0 ? queue.at(0) : undefined);
    const nextMessageId = target?.anchorMessage.id ?? null;
    await setMailboxSearch({
      messageId: nextMessageId,
      threadId: target?.threadId ?? null,
    });
    if ((router.state.location.search.messageId ?? null) !== nextMessageId) {
      return;
    }
    reader.onQueueHandled?.(current.threadId);
    if (target) {
      await markOpenedThreadRead(
        threads.find((entry) => entry.threadId === target.threadId) ?? target,
        mailboxActions
      );
    }
  };
  const clearUnavailableMessage = useEffectEvent(() => {
    if (reader?.queue) {
      void finishQueueEntry();
    } else {
      void setMailboxSearch({ messageId: null, threadId: null });
    }
  });

  useLayoutEffect(() => {
    if (
      activeMailbox === "drafts" ||
      (messageId?.trim() ?? "") === "" ||
      messagesPending ||
      !hasMessagePages ||
      selectedThreadError !== null ||
      selectedMessage
    ) {
      return;
    }

    clearUnavailableMessage();
  }, [
    activeMailbox,
    hasMessagePages,
    messageId,
    messagesPending,
    selectedMessage,
    selectedThreadError,
  ]);

  const openDraft = (message: MessageListItem) => {
    const draftId = message.draftId?.trim() ?? "";
    if (draftId === "") {
      return;
    }

    void setMailboxSearch({ messageId: null });
    onComposeDraftRequested(buildComposeDraftFromSavedDraftMessage(message));
  };

  const activateMessage = (
    nextMessageId: string,
    nextThreadId?: string | null
  ) => {
    const draftMessage = flattenedMessages.find(
      (message) => message.id === nextMessageId && message.draftId !== undefined
    );
    if (draftMessage !== undefined) {
      openDraft(draftMessage);
      return;
    }
    if (activeMailbox === "drafts") {
      return;
    }

    const shouldPushHistory =
      (messageId?.trim() ?? "") === "" &&
      (onePanelDesktop || window.matchMedia("(max-width: 1023.98px)").matches);
    activateListMessage(nextMessageId);
    void setMailboxSearch(
      { messageId: nextMessageId, threadId: nextThreadId ?? null },
      { replace: !shouldPushHistory }
    );
  };

  const openConversation: NonNullable<
    MessageViewProps["onOpenConversation"]
  > = async (target, { signal }) => {
    const currentLocation = router.state.location;
    const currentSearch = mailboxSearchSchema.parse(currentLocation.search);
    const patch = {
      bulkJobId: null,
      calendarConnectionId: null,
      calendarDate: null,
      calendarEventId: null,
      calendarId: null,
      calendarTimeZone: null,
      calendarView: null,
      chatId: target.mailboxId === mailboxId ? undefined : null,
      compose: null,
      mailboxId: target.mailboxId,
      mailto: null,
      messageId: target.messageId,
      query: null,
      reminderId: null,
      threadId: target.threadId,
      workspace: null,
    };
    const expectedSearch = applyMailboxSearchPatch(currentSearch, patch);
    const replace =
      currentSearch.query === "" &&
      currentSearch.mailboxId === target.mailboxId &&
      currentSearch.messageId === target.messageId &&
      currentSearch.threadId === target.threadId;
    await setMailboxSearch(patch, { replace, signal });
    signal.throwIfAborted();
    const settledLocation = router.state.location;
    const settledSearch = mailboxSearchSchema.parse(settledLocation.search);
    const fields = new Set([
      ...Object.keys(expectedSearch),
      ...Object.keys(settledSearch),
    ]);
    if (
      settledLocation.pathname !== currentLocation.pathname ||
      [...fields].some(
        (field) =>
          Reflect.get(expectedSearch, field) !==
          Reflect.get(settledSearch, field)
      )
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "The conversation did not open. Finish your draft or try again.",
      });
    }
    activateListMessage(target.messageId);
    setShouldFocusMessageView(true);
  };

  const handleRefresh = async () => {
    try {
      await refreshMessages();
    } catch (error) {
      toastError(error, { boundary: "mailbox-refresh" });
    }
  };

  const applySearch = (nextQuery: string) => {
    const normalizedQuery = nextQuery.trim();

    if (normalizedQuery === normalizedSearchQuery) {
      resetListSelection();
      void setMailboxSearch({ messageId: null, threadId: null });
      void handleRefresh();
      return;
    }

    onSearchQueryChange(normalizedQuery);
  };

  const filterByLabel: NonNullable<MessageViewProps["onFilterByLabel"]> = (
    label
  ) => {
    setShouldFocusMessageView(false);
    onFocusRequestComplete?.();
    resetListSelection();
    void setMailboxSearch(
      getLabelSearchPatch(mailboxId, label.name, activeMailbox)
    );
  };

  const backToList = () => {
    if ((router.state.location.search.messageId ?? null) !== messageId) {
      return;
    }
    setShouldFocusMessageView(false);
    onFocusRequestComplete?.();
    resetListSelection();
    void setMailboxSearch(
      { messageId: null, threadId: null },
      { replace: true }
    );
  };

  const entries = reader?.queue ?? threads;
  const position = detailOnly
    ? -1
    : entries.findIndex(
        (entry) =>
          entry.anchorMessage.id === messageId ||
          entry.threadId === (threadId ?? selectedMessage?.threadId)
      );
  const step = (index: number) => {
    const target = entries[index];
    return position >= 0 && target !== undefined
      ? () => {
          activateMessage(target.anchorMessage.id, target.threadId);
          void markOpenedThreadRead(
            threads.find((thread) => thread.threadId === target.threadId) ??
              target,
            mailboxActions
          );
        }
      : undefined;
  };
  return (
    <>
      {!detailOnly && (
        <WorkspaceSection
          className={cn({
            flex: !isMessageRouteOpen,
            hidden: isMessageRouteOpen,
            "lg:hidden": onePanelDesktop && isMessageRouteOpen,
          })}
          layout="cell"
        >
          <MessageList
            queueNavigation={
              reader?.queue
                ? { next: step(position + 1), previous: step(position - 1) }
                : undefined
            }
            searchHandle={searchHandle}
            focusedBulkJobId={bulkJobId}
            headerAddon={headerAddon}
            onClearFocusedBulkJob={() => {
              void setMailboxSearch({ bulkJobId: null }, { replace: true });
            }}
            scheduledSentSources={
              activeMailbox === "sent" && mailboxProvider !== "api"
                ? [{ demo: isDemoMode || isManagedDemoMode, mailboxId }]
                : undefined
            }
            listNotices={
              mailboxProvider === "api" ? null : (
                <ReminderDueStrip
                  mailboxId={mailboxId}
                  demo={isDemoMode || isManagedDemoMode}
                />
              )
            }
            wideCompactRows={onePanelDesktop}
            activeMailbox={activeMailbox}
            activeMessageId={messageId}
            activeThreadId={threadId}
            mailboxId={mailboxId}
            mailboxProvider={mailboxProvider}
            error={listState.error}
            hasNextPage={listState.hasNextPage}
            isError={listState.isError}
            isFetchingNextPage={listState.isFetchingNextPage}
            isPending={listState.isPending}
            isRefreshing={listState.isRefreshing}
            mailboxActions={mailboxActions}
            messages={listState.messages}
            onActivateMessage={activateMessage}
            onDeactivateActiveMessage={backToList}
            onFilterByLabel={filterByLabel}
            onLoadMore={loadMoreMessages}
            onKeyboardOpenMessage={() => {
              setShouldFocusMessageView(true);
            }}
            onOpenDraft={openDraft}
            onOpenSidebar={onOpenSidebar}
            onRefresh={() => {
              void handleRefresh();
            }}
            onSearch={applySearch}
            pendingActions={pendingActions}
            searchQuery={normalizedSearchQuery}
          />
        </WorkspaceSection>
      )}

      <WorkspaceSection
        className={cn({
          flex: isMessageRouteOpen,
          hidden: !isMessageRouteOpen,
          "lg:hidden": onePanelDesktop && !isMessageRouteOpen,
        })}
        layout="cell"
      >
        {isMessageRouteOpen && threadLoadFailed ? (
          <EmptyMessageState
            title="Couldn't open conversation"
            description="Try again, or choose another conversation."
            action={
              <ActionFooter>
                <Button onClick={backToList} variant="secondary">
                  Back
                </Button>
                <Button
                  onClick={() => {
                    if (selectedThreadError === null) {
                      void handleRefresh();
                    } else {
                      void refreshSelectedThread();
                    }
                  }}
                >
                  Try again
                </Button>
              </ActionFooter>
            }
          />
        ) : null}
        {isMessageRouteOpen && !threadLoadFailed ? (
          <MessageDetail
            onConversationOpened={recordOpened}
            onOpenConversation={openConversation}
            reader={
              reader && {
                ...reader,
                onHandled: reader.queue
                  ? () => {
                      void finishQueueEntry();
                    }
                  : undefined,
                onNext: step(position + 1),
                onPrevious: step(position - 1),
                position: position < 0 ? undefined : position + 1,
                total: entries.length,
              }
            }
            showDesktopBack={
              mailLayout === "one-panel" &&
              reader?.focused !== true &&
              reader?.replyQueue !== true &&
              reader?.proofOpen !== true
            }
            activeMailbox={activeMailbox}
            detailOnly={detailOnly}
            composeDemoMode={isDemoMode}
            composeManagedDemoMode={isManagedDemoMode}
            composePersistDrafts={persistComposeDrafts}
            composeSenderMailbox={senderMailbox}
            currentUserEmail={currentUserEmail}
            focusOnOpen={shouldFocusMessageView || focusOnOpen === true}
            mixedScope={mixedScope}
            mailboxId={mailboxId}
            mailboxProvider={mailboxProvider}
            mailboxActions={mailboxActions}
            onManageSnippets={onManageSnippets}
            pendingActions={pendingActions}
            isPending={messagesPending}
            onBackToList={backToList}
            onFilterByLabel={filterByLabel}
            onAutoFocusComplete={() => {
              setShouldFocusMessageView(false);
              onFocusRequestComplete?.();
            }}
            selectedMessage={selectedMessage}
          />
        ) : null}
        {!isMessageRouteOpen && activeMailbox !== "drafts" ? (
          <MailboxIdleState
            mailboxIds={[mailboxId]}
            onOpen={(entry) => {
              activateMessage(entry.message.id, entry.message.threadId);
            }}
            threads={threads}
            scope={{ activeMailbox, mailboxId, mailboxProvider }}
          />
        ) : null}
      </WorkspaceSection>
    </>
  );
};

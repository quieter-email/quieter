"use client";

import type {
  MailboxActions,
  MailboxPendingActions,
} from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { MailboxIdleState } from "@quieter/app/features/mailbox/components/mailbox-idle-state";
import { useMailboxListController } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-list-controller";
import { createUnifiedInboxActions } from "@quieter/app/features/mailbox/components/unified-inbox-actions";
import {
  buildUnifiedInboxEntries,
  getUnifiedInboxPageBoundary,
  defaultMailboxColor,
  useUnifiedInboxPreferences,
  writeUnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import type {
  UnifiedInboxMailbox,
  UnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import { MailboxColorPicker } from "@quieter/app/features/message-labels/components/mailbox-color-picker";
import { MessageList } from "@quieter/app/features/message-list/components/message-list";
import type {
  MessageListMailboxContext,
  MessageListProps,
} from "@quieter/app/features/message-list/components/message-list-types";
import { ReminderDueStrip } from "@quieter/app/features/reminders/reminder-due-strip";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import {
  isGmailSandboxMailboxId,
  isManagedSandboxMailboxId,
} from "@quieter/app/lib/sandbox-mailbox";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import {
  hasGroupedMailSearch,
  isMailSearchFilterSupported,
  parseStructuredSearchQuery,
} from "@quieter/mail/search";
import {
  getMailSearchExpressionFilters,
  parseMailSearchExpression,
} from "@quieter/mail/search-expression";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@quieter/ui/popover";
import { toast } from "@quieter/ui/toast";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

const ScheduledSentRows = lazy(async () => {
  const { ScheduledSentRows: Component } =
    await import("@quieter/app/features/scheduled-send/components/scheduled-sent-rows");
  return { default: Component };
});

type SourceState = {
  messages: MessageListItem[];
  paginationMessages: MessageListItem[];
  retainedMessageId: string | null;
  activateMessage: (messageId: string) => void;
  resetSelection: () => void;
  hasNextPage: boolean;
  isPending: boolean;
  isFetchingNextPage: boolean;
  error: unknown;
  syncError: unknown;
  fetchNextPage: () => Promise<{ error: unknown }>;
  refetch: () => Promise<{ error: unknown }>;
  mailboxActions: MailboxActions;
  pendingActions: MailboxPendingActions;
};

const emptySeenThreads = new Set<string>();

type ConnectedMailbox = UnifiedInboxMailbox & { provider: "gmail" | "managed" };

type UnifiedInboxPanelProps = {
  wideCompactRows: boolean;
  activeMailbox: MailboxCategory;
  mailboxes: UnifiedInboxMailbox[];
  userId: string;
  searchQuery: string;
  onSearch: (query: string) => void;
  onFilterByLabel: MessageListProps["onFilterByLabel"];
  onOpenSidebar: () => void;
  onSelectMessage: (
    mailboxId: string,
    messageId: string,
    threadId: string
  ) => void;
  onDeactivateActiveMessage: () => void;
  onOpenDraft: (mailboxId: string, message: MessageListItem) => void;
  onKeyboardOpenMessage?: () => void;
  activeMailboxId: string | null;
  activeMessageId: string | null;
  activeThreadId: string | null;
  onReconnectMailbox?: (mailbox: UnifiedInboxMailbox) => void;
};

const UnifiedInboxSource = ({
  activeMailbox,
  activeMessageId,
  activeThreadId,
  mailbox,
  onChange,
  searchQuery,
  sourceKey,
  selectionScopeKey,
}: {
  activeMailbox: MailboxCategory;
  activeMessageId: string | null;
  activeThreadId: string | null;
  mailbox: ConnectedMailbox;
  onChange: (sourceKey: string, state: SourceState | null) => void;
  searchQuery: string;
  sourceKey: string;
  selectionScopeKey: string;
}) => {
  const {
    activateListMessage,
    fetchNextPage,
    flattenedMessages,
    listState,
    mailboxActions,
    paginationMessages,
    pendingActions,
    refreshMessages,
    resetListSelection,
    retainedMessageId,
    syncError,
  } = useMailboxListController({
    activeMailbox,
    isDemoMode: isGmailSandboxMailboxId(mailbox.id),
    isManagedDemoMode: isManagedSandboxMailboxId(mailbox.id),
    mailboxId: mailbox.id,
    mailboxProvider: mailbox.provider,
    messageId: activeMessageId,
    searchQuery,
    selectionScopeKey,
    threadId: activeThreadId,
  });
  const { error, hasNextPage, isFetchingNextPage, isPending } = listState;
  const refreshSource = useCallback(async () => {
    await refreshMessages();
    return { error: null };
  }, [refreshMessages]);
  useEffect(() => {
    onChange(sourceKey, {
      activateMessage: activateListMessage,
      error,
      fetchNextPage,
      hasNextPage,
      isFetchingNextPage,
      isPending,
      mailboxActions,
      messages: flattenedMessages,
      paginationMessages,
      pendingActions,
      refetch: refreshSource,
      resetSelection: resetListSelection,
      retainedMessageId,
      syncError: syncError ?? null,
    });
  }, [
    activateListMessage,
    sourceKey,
    onChange,
    error,
    syncError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPending,
    mailboxActions,
    flattenedMessages,
    paginationMessages,
    pendingActions,
    refreshSource,
    resetListSelection,
    retainedMessageId,
  ]);
  useEffect(
    () => () => {
      onChange(sourceKey, null);
    },
    [sourceKey, onChange]
  );
  return null;
};

export const UnifiedInboxPanel = ({
  wideCompactRows,
  activeMailbox,
  activeMailboxId,
  activeMessageId,
  activeThreadId,
  mailboxes,
  onDeactivateActiveMessage,
  onFilterByLabel,
  onKeyboardOpenMessage,
  onOpenDraft,
  onOpenSidebar,
  onReconnectMailbox,
  onSearch,
  onSelectMessage,
  searchQuery,
  userId,
}: UnifiedInboxPanelProps) => {
  const preferences = useUnifiedInboxPreferences(userId);
  const {
    accessibleIds,
    accessibleMailboxes,
    connectedMailboxes,
    hasUnsupportedSearch,
    queryMailboxes,
    reconnectMailboxes,
    selectedMailboxes,
    selectionScopeKey,
  } = useMemo(() => {
    const accessible = mailboxes.filter(
      (mailbox): mailbox is ConnectedMailbox => mailbox.provider !== "api"
    );
    const ids = accessible.map((mailbox) => mailbox.id);
    const selected = accessible.filter(
      (mailbox) => !preferences.excludedIds.includes(mailbox.id)
    );
    const connected = selected.filter(
      (mailbox) => mailbox.connectionStatus === "connected"
    );
    const reconnect = selected.filter(
      (mailbox) => mailbox.connectionStatus === "needs_reconnect"
    );
    const trimmedSearch = searchQuery.trim();
    let { filters } = parseStructuredSearchQuery(trimmedSearch);
    let invalidGrouping = false;
    if (hasGroupedMailSearch(trimmedSearch)) {
      try {
        filters = getMailSearchExpressionFilters(
          parseMailSearchExpression(trimmedSearch)
        );
      } catch {
        invalidGrouping =
          activeMailbox === "important" ||
          connected.some((mailbox) => mailbox.provider === "managed");
      }
    }
    const unsupported =
      invalidGrouping ||
      filters.some((filter) =>
        connected.some(
          (mailbox) =>
            !isMailSearchFilterSupported(
              mailbox.provider,
              filter,
              activeMailbox
            )
        )
      );
    return {
      accessibleIds: ids,
      accessibleMailboxes: accessible,
      connectedMailboxes: connected,
      hasUnsupportedSearch: unsupported,
      queryMailboxes: unsupported ? [] : connected,
      reconnectMailboxes: reconnect,
      selectedMailboxes: selected,
      selectionScopeKey: JSON.stringify([
        userId,
        activeMailbox,
        trimmedSearch,
        selected.map((mailbox) => mailbox.id),
      ]),
    };
  }, [activeMailbox, mailboxes, preferences.excludedIds, searchQuery, userId]);
  const [sourceStates, setSourceStates] = useState<Record<string, SourceState>>(
    {}
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const normalizedSearch = searchQuery.trim();
  const [visibleHistory, setVisibleHistory] = useState(() => ({
    scopeKey: selectionScopeKey,
    threads: new Set<string>(),
  }));
  const seenThreads =
    visibleHistory.scopeKey === selectionScopeKey
      ? visibleHistory.threads
      : emptySeenThreads;
  const onSourceChange = useCallback(
    (key: string, state: SourceState | null) => {
      setSourceStates((current) => {
        if (state === null) {
          if (!(key in current)) {
            return current;
          }
          return Object.fromEntries(
            Object.entries(current).filter(([id]) => id !== key)
          );
        }
        const previous = current[key];
        if (
          previous !== undefined &&
          previous.messages === state.messages &&
          previous.paginationMessages === state.paginationMessages &&
          previous.retainedMessageId === state.retainedMessageId &&
          previous.activateMessage === state.activateMessage &&
          previous.resetSelection === state.resetSelection &&
          previous.error === state.error &&
          previous.syncError === state.syncError &&
          previous.hasNextPage === state.hasNextPage &&
          previous.isPending === state.isPending &&
          previous.isFetchingNextPage === state.isFetchingNextPage &&
          previous.fetchNextPage === state.fetchNextPage &&
          previous.refetch === state.refetch &&
          previous.mailboxActions === state.mailboxActions &&
          previous.pendingActions === state.pendingActions
        ) {
          return current;
        }
        return { ...current, [key]: state };
      });
    },
    []
  );
  const {
    adapter,
    connectedStates,
    failedSources,
    failedUpdateSources,
    hasNextPage,
    hasPendingSources,
    isFetchingMore,
    originalMessageById,
    pendingSources,
    readySources,
    refreshableSources,
    sourceMailboxByMessageId,
    syntheticMessages,
    visibleThreadKeys,
  } = useMemo(() => {
    const nextConnectedStates = queryMailboxes.map((mailbox) => ({
      mailbox,
      state:
        sourceStates[
          JSON.stringify([mailbox.id, activeMailbox, normalizedSearch])
        ],
    }));
    const nextPendingSources = nextConnectedStates.filter(
      ({ state }) =>
        state === undefined || (state.isPending && state.messages.length === 0)
    );
    const nextReadySources = nextConnectedStates.filter(
      ({ state }) =>
        state !== undefined &&
        (state.messages.length > 0 ||
          (!state.isPending && state.error === null))
    );
    const nextVisibleEntries = buildUnifiedInboxEntries(
      nextReadySources.map(({ mailbox, state }) => ({
        hasNextPage:
          state !== undefined &&
          !state.isPending &&
          state.error === null &&
          state.hasNextPage,
        mailboxId: mailbox.id,
        messages: state?.messages ?? [],
        paginationMessages: state?.paginationMessages ?? [],
        retainedMessageId: state?.retainedMessageId ?? null,
      })),
      seenThreads
    );
    const nextVisibleThreadKeys = nextVisibleEntries.map(
      ({ mailboxId, message }) => JSON.stringify([mailboxId, message.threadId])
    );
    const nextRealContexts = new Map<string, MessageListMailboxContext>();
    const nextOriginalThreadById = new Map<string, ThreadListEntry>();
    const nextOriginalMessageById = new Map<string, MessageListItem>();
    const nextSourceMailboxByMessageId = new Map<string, string>();
    const nextSyntheticMessages: MessageListItem[] = [];
    for (const { mailbox, state } of nextReadySources) {
      if (state === undefined) {
        continue;
      }
      const originalThreads =
        activeMailbox === "drafts"
          ? state.messages.map((message): ThreadListEntry => ({
              anchorMessage: message,
              attachmentCount:
                message.threadAttachmentCount ??
                message.attachments?.length ??
                0,
              attachmentNames:
                message.threadAttachmentNames ??
                message.attachments?.map((attachment) => attachment.fileName) ??
                [],
              isImportant: false,
              messageCount: Math.max(1, message.threadMessageCount ?? 0),
              messages: [message],
              participants: [],
              preview: message.snippet?.trim() ?? "",
              subject: message.subject?.trim() ?? "(No subject)",
              threadId: message.draftId ?? message.id,
              threadLabelIds: message.threadLabelIds ?? message.labelIds ?? [],
              unreadCount: 0,
            }))
          : buildThreadListEntries(state.messages);
      for (const thread of originalThreads) {
        const uiThreadId = JSON.stringify([mailbox.id, thread.threadId]);
        const originalMessageIds = new Map<string, string>();
        for (const message of thread.messages) {
          originalMessageIds.set(
            JSON.stringify([mailbox.id, message.id]),
            message.id
          );
        }
        const color =
          preferences.colors[mailbox.id] ?? defaultMailboxColor(mailbox.id);
        nextRealContexts.set(uiThreadId, {
          badge: (
            <ColorSwatch
              color={color.startsWith("#") ? color : `var(--q-${color})`}
              shape="square"
              size="sm"
            />
          ),
          displayName: mailbox.displayName,
          emailAddress: mailbox.emailAddress,
          mailboxActions: state.mailboxActions,
          mailboxId: mailbox.id,
          mailboxProvider: mailbox.provider,
          originalMessageIds,
          originalThreadId: thread.threadId,
          pendingActions: state.pendingActions,
        });
        nextOriginalThreadById.set(uiThreadId, thread);
      }
    }
    for (const { mailboxId, message } of nextVisibleEntries) {
      const uiMessageId = JSON.stringify([mailboxId, message.id]);
      const uiThreadId = JSON.stringify([
        mailboxId,
        activeMailbox === "drafts"
          ? (message.draftId ?? message.id)
          : message.threadId,
      ]);
      if (!nextRealContexts.has(uiThreadId)) {
        continue;
      }
      nextOriginalMessageById.set(uiMessageId, message);
      nextSourceMailboxByMessageId.set(uiMessageId, mailboxId);
      nextSyntheticMessages.push({
        ...message,
        draftId:
          message.draftId === undefined
            ? undefined
            : JSON.stringify([mailboxId, message.draftId]),
        id: uiMessageId,
        threadId: uiThreadId,
      });
    }
    const nextAdapter = createUnifiedInboxActions({
      contextsByThreadId: nextRealContexts,
      originalMessageById: nextOriginalMessageById,
      originalThreadById: nextOriginalThreadById,
    });
    return {
      adapter: nextAdapter,
      connectedStates: nextConnectedStates,
      failedSources: nextConnectedStates.filter(
        ({ state }) => state !== undefined && state.error !== null
      ),
      failedUpdateSources: nextConnectedStates.filter(
        ({ state }) =>
          state !== undefined &&
          state.error === null &&
          state.syncError !== null
      ),
      hasNextPage: nextReadySources.some(
        ({ state }) =>
          state !== undefined &&
          !state.isPending &&
          state.hasNextPage &&
          state.error === null
      ),
      hasPendingSources: nextPendingSources.length > 0,
      isFetchingMore: nextConnectedStates.some(
        ({ state }) => state?.isFetchingNextPage
      ),
      originalMessageById: nextOriginalMessageById,
      pendingSources: nextPendingSources,
      readySources: nextReadySources,
      refreshableSources: nextConnectedStates.filter(
        ({ state }) => state !== undefined && !state.isPending
      ),
      sourceMailboxByMessageId: nextSourceMailboxByMessageId,
      syntheticMessages: nextSyntheticMessages,
      visibleThreadKeys: nextVisibleThreadKeys,
    };
  }, [
    activeMailbox,
    normalizedSearch,
    preferences.colors,
    queryMailboxes,
    seenThreads,
    sourceStates,
  ]);
  if (
    visibleHistory.scopeKey !== selectionScopeKey ||
    visibleThreadKeys.some((key) => !seenThreads.has(key))
  ) {
    setVisibleHistory({
      scopeKey: selectionScopeKey,
      threads: new Set([...seenThreads, ...visibleThreadKeys]),
    });
  }
  const { mailboxContextsByThreadId } = adapter;

  const updatePreferences = (next: UnifiedInboxPreferences) => {
    writeUnifiedInboxPreferences(userId, next, accessibleIds);
  };
  const toggleMailbox = (mailboxId: string) => {
    for (const { state } of connectedStates) {
      state?.resetSelection();
    }
    const isExcluded = preferences.excludedIds.includes(mailboxId);
    if (
      !isExcluded &&
      mailboxId === activeMailboxId &&
      activeMessageId !== null
    ) {
      onDeactivateActiveMessage();
    }
    const excludedIds = isExcluded
      ? preferences.excludedIds.filter((id) => id !== mailboxId)
      : [...preferences.excludedIds, mailboxId];
    updatePreferences({ ...preferences, excludedIds });
  };
  const setColor = (mailboxId: string, color: MailboxLabelColor) => {
    updatePreferences({
      ...preferences,
      colors: { ...preferences.colors, [mailboxId]: color },
    });
  };
  const refresh = async () => {
    if (isRefreshing || refreshableSources.length === 0) {
      return;
    }
    for (const { state } of refreshableSources) {
      state?.resetSelection();
    }
    setIsRefreshing(true);
    try {
      const results = await Promise.allSettled(
        refreshableSources.map(async ({ state }) => {
          const result = await state?.refetch();
          if (
            result !== undefined &&
            result.error !== null &&
            result.error !== undefined
          ) {
            throw new Error("Could not refresh inbox.", {
              cause: result.error,
            });
          }
        })
      );
      const failures = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      for (const failure of failures) {
        toastError(failure.reason, { boundary: "unified-inbox-refresh" });
      }
      if (failures.length === 0) {
        toast.success("Inboxes refreshed.");
      }
    } finally {
      setIsRefreshing(false);
    }
  };
  const loadMore = async () => {
    const sources = readySources.filter(
      ({ state }) =>
        state !== undefined &&
        !state.isPending &&
        state.hasNextPage &&
        state.error === null
    );
    const { blockingSourceIds } = getUnifiedInboxPageBoundary(
      sources.map(({ mailbox, state }) => ({
        hasNextPage: true,
        mailboxId: mailbox.id,
        messages: state?.messages ?? [],
        paginationMessages: state?.paginationMessages ?? [],
      }))
    );
    const blockingIds = new Set(blockingSourceIds);
    const results = await Promise.allSettled(
      sources
        .filter(
          ({ mailbox, state }) =>
            blockingIds.has(mailbox.id) && !state?.isFetchingNextPage
        )
        .map(async ({ state }) => {
          const page = await state?.fetchNextPage();
          if (
            page !== undefined &&
            page.error !== null &&
            page.error !== undefined
          ) {
            throw new Error("Could not load more messages.", {
              cause: page.error,
            });
          }
        })
    );
    for (const result of results) {
      if (result.status === "rejected") {
        toastError(result.reason, { boundary: "unified-inbox-page" });
      }
    }
  };
  const retryMailbox = async (mailboxId: string) => {
    try {
      const result =
        await sourceStates[
          JSON.stringify([mailboxId, activeMailbox, normalizedSearch])
        ]?.refetch();
      if (
        result !== undefined &&
        result.error !== null &&
        result.error !== undefined
      ) {
        throw new Error("Could not retry inbox.", { cause: result.error });
      }
    } catch (error) {
      toastError(error, { boundary: "unified-inbox-retry" });
    }
  };
  const searchMailbox =
    connectedMailboxes.find((mailbox) => mailbox.id === activeMailboxId) ??
    connectedMailboxes[0] ??
    mailboxes.find((mailbox) => mailbox.id === activeMailboxId) ??
    mailboxes[0];
  const listError =
    failedSources.length === connectedStates.length &&
    connectedStates.length > 0 &&
    syntheticMessages.length === 0
      ? failedSources[0]?.state?.error
      : null;
  const listNotices = (
    <>
      <ReminderDueStrip
        scopes={selectedMailboxes.map((mailbox) => ({
          demo:
            isGmailSandboxMailboxId(mailbox.id) ||
            isManagedSandboxMailboxId(mailbox.id),
          label: mailbox.emailAddress,
          mailboxId: mailbox.id,
        }))}
      />
      {hasUnsupportedSearch && (
        <div
          className="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-2 text-body-sm"
          role="alert"
        >
          <span>
            This search expression is unavailable for the selected inboxes. Edit
            the query or change your selected inboxes.
          </span>
          <Button
            onClick={() => {
              onSearch("");
            }}
            size="sm"
            variant="outline"
          >
            Clear search
          </Button>
        </div>
      )}
      {selectedMailboxes.length === 0 && (
        <p className="rounded-md bg-muted px-3 py-3 text-body-sm text-muted-fg">
          Choose an inbox to show its messages.
        </p>
      )}
      {reconnectMailboxes.map((mailbox) => (
        <div
          className="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-2 text-body-sm"
          key={mailbox.id}
        >
          <span>
            {mailbox.displayName?.trim() || mailbox.emailAddress} needs to be
            reconnected.
          </span>
          {onReconnectMailbox !== undefined && (
            <Button
              onClick={() => {
                onReconnectMailbox(mailbox);
              }}
              size="sm"
              variant="outline"
            >
              Reconnect
            </Button>
          )}
        </div>
      ))}
      {pendingSources.length > 0 && syntheticMessages.length > 0 && (
        <p
          aria-live="polite"
          className="rounded-md bg-muted px-3 py-2 text-caption text-muted-fg"
        >
          {pendingSources.length === 1
            ? `Loading ${pendingSources[0]?.mailbox.displayName?.trim() || pendingSources[0]?.mailbox.emailAddress}…`
            : `Loading ${pendingSources.length} more inboxes…`}
        </p>
      )}
      {failedSources.map(({ mailbox }) => (
        <div
          className="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-2 text-body-sm"
          key={mailbox.id}
        >
          <span>
            {mailbox.displayName?.trim() || mailbox.emailAddress} could not
            load.
          </span>
          <Button
            onClick={() => {
              void retryMailbox(mailbox.id);
            }}
            size="sm"
            variant="outline"
          >
            Retry
          </Button>
        </div>
      ))}
      {failedUpdateSources.map(({ mailbox }) => (
        <div
          className="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-2 text-body-sm"
          key={mailbox.id}
        >
          <span>
            Updates for {mailbox.displayName?.trim() || mailbox.emailAddress}{" "}
            could not load. You can still browse its messages.
          </span>
          <Button
            onClick={() => {
              void retryMailbox(mailbox.id);
            }}
            size="sm"
            variant="outline"
          >
            Retry
          </Button>
        </div>
      ))}
    </>
  );
  const headerAddon = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-3 overflow-hidden">
        {selectedMailboxes.slice(0, 3).map((mailbox) => {
          const color =
            preferences.colors[mailbox.id] ?? defaultMailboxColor(mailbox.id);
          return (
            <IconButtonTooltip
              key={mailbox.id}
              label={`${mailbox.displayName?.trim() || mailbox.emailAddress}, ${mailbox.emailAddress}`}
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-muted-fg">
                <ColorSwatch
                  color={color.startsWith("#") ? color : `var(--q-${color})`}
                  shape="square"
                  size="sm"
                />
                <span className="truncate">
                  {mailbox.displayName?.trim() || mailbox.emailAddress}
                </span>
              </span>
            </IconButtonTooltip>
          );
        })}
        {selectedMailboxes.length > 3 && (
          <span className="text-micro text-muted-fg">
            +{selectedMailboxes.length - 3}
          </span>
        )}
        {selectedMailboxes.length === 0 && (
          <span className="text-caption text-muted-fg">All inboxes</span>
        )}
      </div>
      <Popover>
        <PopoverTrigger
          aria-label="Choose inboxes"
          render={<Button size="compact" variant="ghost" />}
        >
          Inboxes ({selectedMailboxes.length})
        </PopoverTrigger>
        <PopoverContent
          align="end"
          // oxlint-disable-next-line shadcn/no-restyle -- Keep mailbox choices readable at compact width.
          className="w-72 p-2"
        >
          <p className="px-2 py-1 text-caption font-medium text-muted-fg">
            Show inboxes
          </p>
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {accessibleMailboxes.map((mailbox) => (
              <div
                className="rounded-md px-2 py-2 hover:bg-control-hover"
                key={mailbox.id}
              >
                <label
                  className="flex cursor-default items-start gap-2"
                  htmlFor={`unified-inbox-${mailbox.id}`}
                >
                  <Checkbox
                    id={`unified-inbox-${mailbox.id}`}
                    aria-label={`Show ${mailbox.displayName?.trim() || mailbox.emailAddress}`}
                    checked={!preferences.excludedIds.includes(mailbox.id)}
                    className="mt-1"
                    onCheckedChange={() => {
                      toggleMailbox(mailbox.id);
                    }}
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-sm font-medium text-fg">
                      {mailbox.displayName?.trim() || mailbox.emailAddress}
                    </span>
                    <span
                      className="block truncate text-caption text-muted-fg"
                      title={mailbox.emailAddress}
                    >
                      {mailbox.emailAddress}
                    </span>
                  </span>
                </label>
                <MailboxColorPicker
                  className="mt-2 ml-5"
                  label={`Color for ${mailbox.displayName?.trim() || mailbox.emailAddress}`}
                  onChange={(color) => {
                    setColor(mailbox.id, color);
                  }}
                  showPresets
                  value={
                    preferences.colors[mailbox.id] ??
                    defaultMailboxColor(mailbox.id)
                  }
                />
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );

  return (
    <>
      <WorkspaceSection
        className={cn({
          flex: !activeMessageId,
          hidden: !!activeMessageId,
          "lg:hidden": wideCompactRows && !!activeMessageId,
        })}
        layout="cell"
      >
        <div className="flex h-full min-h-0 flex-col">
          {queryMailboxes.map((mailbox) => {
            const sourceKey = JSON.stringify([
              mailbox.id,
              activeMailbox,
              normalizedSearch,
            ]);
            return (
              <UnifiedInboxSource
                activeMailbox={activeMailbox}
                activeMessageId={
                  mailbox.id === activeMailboxId ? activeMessageId : null
                }
                activeThreadId={
                  mailbox.id === activeMailboxId ? activeThreadId : null
                }
                key={mailbox.id}
                mailbox={mailbox}
                onChange={onSourceChange}
                searchQuery={normalizedSearch}
                sourceKey={sourceKey}
                selectionScopeKey={selectionScopeKey}
              />
            );
          })}
          <MessageList
            wideCompactRows={wideCompactRows}
            activeMailbox={activeMailbox}
            activeMessageId={
              activeMailboxId !== null && activeMessageId !== null
                ? JSON.stringify([activeMailboxId, activeMessageId])
                : null
            }
            activeThreadId={
              activeMailboxId !== null && activeThreadId !== null
                ? JSON.stringify([activeMailboxId, activeThreadId])
                : null
            }
            error={listError}
            hasNextPage={hasNextPage}
            hasPendingSources={hasPendingSources}
            headerAddon={headerAddon}
            isError={listError !== null && listError !== undefined}
            isFetchingNextPage={isFetchingMore}
            isPending={hasPendingSources && syntheticMessages.length === 0}
            isRefreshing={isRefreshing}
            suppressEmptyState={
              failedSources.length > 0 ||
              selectedMailboxes.length === 0 ||
              (reconnectMailboxes.length > 0 &&
                connectedMailboxes.length === 0) ||
              hasUnsupportedSearch
            }
            leadingRows={
              activeMailbox === "sent" ? (
                <Suspense fallback={null}>
                  <ScheduledSentRows
                    searchQuery={normalizedSearch}
                    sources={connectedMailboxes.map((mailbox) => {
                      const color =
                        preferences.colors[mailbox.id] ??
                        defaultMailboxColor(mailbox.id);
                      return {
                        badge: (
                          <ColorSwatch
                            color={
                              color.startsWith("#")
                                ? color
                                : `var(--q-${color})`
                            }
                            shape="square"
                            size="sm"
                          />
                        ),
                        demo:
                          isGmailSandboxMailboxId(mailbox.id) ||
                          isManagedSandboxMailboxId(mailbox.id),
                        emailAddress: mailbox.emailAddress,
                        mailboxId: mailbox.id,
                      };
                    })}
                  />
                </Suspense>
              ) : undefined
            }
            listNotices={listNotices}
            mailboxActions={adapter.mailboxActions}
            mailboxContextsByThreadId={mailboxContextsByThreadId}
            mailboxId={searchMailbox?.id ?? ""}
            mailboxProvider={searchMailbox?.provider ?? "managed"}
            messages={[{ messages: syntheticMessages }]}
            onActivateMessage={(uiMessageId) => {
              const original = originalMessageById.get(uiMessageId);
              const sourceId = sourceMailboxByMessageId.get(uiMessageId);
              if (original !== undefined && sourceId !== undefined) {
                if (activeMailbox === "drafts") {
                  onOpenDraft(sourceId, original);
                  return;
                }
                const sourceKey = JSON.stringify([
                  sourceId,
                  activeMailbox,
                  normalizedSearch,
                ]);
                sourceStates[sourceKey]?.activateMessage(original.id);
                onSelectMessage(sourceId, original.id, original.threadId);
              }
            }}
            onDeactivateActiveMessage={() => {
              for (const { state } of connectedStates) {
                state?.resetSelection();
              }
              onDeactivateActiveMessage();
            }}
            onFilterByLabel={onFilterByLabel}
            onKeyboardOpenMessage={onKeyboardOpenMessage}
            onLoadMore={() => {
              void loadMore();
            }}
            onOpenDraft={(uiMessage) => {
              const original = originalMessageById.get(uiMessage.id);
              const sourceId = sourceMailboxByMessageId.get(uiMessage.id);
              if (original !== undefined && sourceId !== undefined) {
                onOpenDraft(sourceId, original);
              }
            }}
            onOpenSidebar={onOpenSidebar}
            onRefresh={() => {
              void refresh();
            }}
            onSearch={(nextQuery) => {
              const normalizedQuery = nextQuery.trim();
              for (const { state } of connectedStates) {
                state?.resetSelection();
              }
              onSearch(normalizedQuery);
              if (normalizedQuery === normalizedSearch) {
                void refresh();
              }
            }}
            pendingActions={adapter.pendingActions}
            searchQuery={normalizedSearch}
            searchMailboxes={connectedMailboxes.map((mailbox) => ({
              mailboxId: mailbox.id,
              mailboxProvider: mailbox.provider,
            }))}
            selectionScopeKey={selectionScopeKey}
          />
        </div>
      </WorkspaceSection>
      {activeMessageId ? null : (
        <WorkspaceSection
          className={cn("hidden", { "lg:hidden": wideCompactRows })}
          layout="cell"
        >
          <MailboxIdleState
            mailboxIds={connectedMailboxes.map((mailbox) => mailbox.id)}
            onOpen={(entry) => {
              onSelectMessage(
                entry.mailboxId,
                entry.message.id,
                entry.message.threadId
              );
            }}
            threads={buildThreadListEntries(syntheticMessages)}
            scope={{
              activeMailbox,
              mailboxContextsByThreadId,
              mailboxId: searchMailbox?.id ?? "",
              mailboxProvider: searchMailbox?.provider ?? "managed",
            }}
          />
        </WorkspaceSection>
      )}
    </>
  );
};

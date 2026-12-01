"use client";

import {
  AlarmClockIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  InboxIcon,
  Flag01Icon,
  Delete01Icon,
  Delete02Icon,
  Mail01Icon,
  MailOpen02Icon,
} from "@hugeicons/core-free-icons";
import {
  omitDisabledHotkeys,
  shouldIgnoreAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { MessageListHeader } from "@quieter/app/features/message-list/components/message-list-header";
import { MessageListScrollPane } from "@quieter/app/features/message-list/components/message-list-scroll-pane";
import {
  MessageListSelectionToolbar,
  MessageListSelectionTray,
} from "@quieter/app/features/message-list/components/message-list-selection-toolbar";
import type {
  MessageListBulkAction,
  MessageListBulkLabels,
  MessageListProps,
} from "@quieter/app/features/message-list/components/message-list-types";
import { useMessageListSelection } from "@quieter/app/features/message-list/components/use-message-list-selection";
import { MessageListSearch } from "@quieter/app/features/message-search/components/message-list-search";
import { RelatedEmails } from "@quieter/app/features/message-search/components/related-emails";
import { isPlainTextMailSearch } from "@quieter/app/features/message-search/state/message-list-search-state";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { useElementVisible } from "@quieter/app/lib/use-element-visible";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import { Button } from "@quieter/ui/button";
import { toast } from "@quieter/ui/toast";
import { useHotkeys } from "@tanstack/react-hotkeys";
import type { UseHotkeyDefinition } from "@tanstack/react-hotkeys";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";

import { MailSnoozeDialog } from "../../mailbox/components/mail-snooze-dialog";
import { getMailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import type { MailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import { useScheduledSentRows } from "../../scheduled-send/components/use-scheduled-sent-rows";
import { useMessageListCommands } from "./use-message-list-commands";

const buildDraftListEntry = (
  message: MessageListItem,
  useScopedThreadId: boolean
): ThreadListEntry => ({
  anchorMessage: message,
  attachmentCount:
    message.threadAttachmentCount ?? message.attachments?.length ?? 0,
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
  threadId: useScopedThreadId
    ? message.threadId
    : (message.draftId ?? message.id),
  threadLabelIds: message.threadLabelIds ?? message.labelIds ?? [],
  unreadCount: 0,
});

const NO_LABELS: MailboxLabel[] = [];

const formatConversationCount = (count: number) =>
  `${count} ${count === 1 ? "conversation" : "conversations"}`;

/**
 * One source of truth for action feedback, so a menu click and its keyboard
 * shortcut always confirm the same thing.
 */
const threadActionSuccessMessage = {
  deleteDrafts: (threads: ThreadListEntry[]) =>
    `${threads.length} ${threads.length === 1 ? "draft" : "drafts"} deleted.`,
  markRead: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} marked as Read.`,
  markSpam: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} marked as Spam.`,
  markUnread: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} marked as Unread.`,
  moveToTrash: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} moved to Trash.`,
  unmarkSpam: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} removed from Spam.`,
} as const;

const DONE_BULK_ACTION_IDS: ReadonlySet<string> = new Set([
  "mark-threads-done",
  "return-threads-to-inbox",
]);

type MessageListHotkeyContext = {
  actionHotkeysEnabled: boolean;
  bulkActions: MessageListBulkAction[];
  canMarkRead: boolean;
  canOpenBulkLabels: boolean;
  activeMailbox: MailboxCategory;
  activeMessageId: string | null | undefined;
  listNavigationHotkeysEnabled: boolean;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxProvider: MessageListProps["mailboxProvider"];
  onDeactivateActiveMessage: MessageListProps["onDeactivateActiveMessage"];
  openAdjacentThread: (offset: 1 | -1) => void;
  openBulkLabels: () => void;
  openFocusedThread: () => void;
  runActionThreads: (
    action: (threads: ThreadListEntry[]) => void | Promise<void>,
    successMessage: (threads: ThreadListEntry[]) => string,
    options?: { closeActiveIfIncluded?: boolean }
  ) => Promise<void>;
  selection: ReturnType<typeof useMessageListSelection>;
  threadedMessages: ThreadListEntry[];
};

const buildMessageListHotkeys = (
  context: MessageListHotkeyContext
): UseHotkeyDefinition[] => [
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      if ((context.activeMessageId?.trim() ?? "") !== "") {
        context.openAdjacentThread(1);
        return;
      }
      context.selection.focusThreadByOffset(1);
    },
    hotkey: "J",
    options: { enabled: context.threadedMessages.length > 0 },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      if ((context.activeMessageId?.trim() ?? "") !== "") {
        context.openAdjacentThread(-1);
        return;
      }
      context.selection.focusThreadByOffset(-1);
    },
    hotkey: "K",
    options: { enabled: context.threadedMessages.length > 0 },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      context.openFocusedThread();
    },
    hotkey: "O",
    options: { enabled: context.listNavigationHotkeysEnabled },
  },
  {
    callback: (event: KeyboardEvent) => {
      const control =
        event.target instanceof Element
          ? event.target.closest(
              "button, a[href], input, select, textarea, summary, [role='button'], [role='link']"
            )
          : null;
      if (
        event.defaultPrevented ||
        shouldIgnoreAppShortcut(event) ||
        (control !== null && !control.matches("[data-message-row-trigger]"))
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      context.openFocusedThread();
    },
    hotkey: "Enter",
    options: {
      enabled: context.listNavigationHotkeysEnabled,
      preventDefault: false,
      stopPropagation: false,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      context.selection.toggleFocusedThreadSelection();
    },
    hotkey: "X",
    options: { enabled: context.listNavigationHotkeysEnabled },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      if ((context.activeMessageId?.trim() ?? "") !== "") {
        context.selection.requestFocusRing();
        context.onDeactivateActiveMessage();
        return;
      }
      context.selection.clearSelection();
    },
    hotkey: "U",
    options: {
      enabled:
        context.threadedMessages.length > 0 ||
        (context.activeMessageId?.trim() ?? "") !== "",
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      void context.runActionThreads(
        context.mailboxActions.moveThreadsToTrash,
        threadActionSuccessMessage.moveToTrash,
        { closeActiveIfIncluded: true }
      );
    },
    hotkey: "Shift+3",
    options: {
      enabled:
        context.actionHotkeysEnabled &&
        context.mailboxProvider === "gmail" &&
        context.activeMailbox !== "trash",
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      void context.runActionThreads(
        context.mailboxActions.markThreadsAsSpam,
        threadActionSuccessMessage.markSpam,
        { closeActiveIfIncluded: true }
      );
    },
    hotkey: "Shift+1",
    options: {
      enabled:
        context.actionHotkeysEnabled &&
        context.mailboxProvider === "gmail" &&
        (context.activeMailbox === "inbox" ||
          context.activeMailbox === "important"),
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      void context.runActionThreads(
        context.mailboxActions.markThreadsAsRead,
        threadActionSuccessMessage.markRead
      );
    },
    hotkey: "Shift+I",
    options: { enabled: context.actionHotkeysEnabled && context.canMarkRead },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      void context.runActionThreads(
        context.mailboxActions.markThreadsAsUnread,
        threadActionSuccessMessage.markUnread
      );
    },
    hotkey: "Shift+U",
    options: { enabled: context.actionHotkeysEnabled && context.canMarkRead },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      context.openBulkLabels();
    },
    hotkey: "L",
    options: {
      enabled: context.actionHotkeysEnabled && context.canOpenBulkLabels,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      const action = context.bulkActions.find((entry) =>
        DONE_BULK_ACTION_IDS.has(entry.id)
      );
      if (action?.disabled !== true) {
        void action?.onSelect();
      }
    },
    hotkey: "E",
    options: {
      enabled:
        context.actionHotkeysEnabled &&
        context.bulkActions.some(
          (action) =>
            DONE_BULK_ACTION_IDS.has(action.id) && action.disabled !== true
        ),
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (shouldIgnoreAppShortcut(event)) {
        return;
      }
      void context.bulkActions
        .find((action) => action.id === "toggle-importance")
        ?.onSelect();
    },
    hotkey: "I",
    options: {
      enabled:
        context.actionHotkeysEnabled &&
        context.bulkActions.some((action) => action.id === "toggle-importance"),
    },
  },
];

const getActionThreads = (
  selectedThreads: ThreadListEntry[],
  focusedThread: ThreadListEntry | null
) => {
  if (selectedThreads.length > 0) {
    return selectedThreads;
  }
  if (focusedThread !== null) {
    return [focusedThread];
  }
  return [];
};

const getThreadsSnoozeAction = (
  threads: readonly ThreadListEntry[]
): MailSnoozeAction | null => {
  const [action, ...others] = new Set(
    threads.map((thread) =>
      getMailSnoozeAction(thread.anchorMessage.snooze, thread.messages)
    )
  );
  return others.length === 0 ? (action ?? null) : null;
};

const buildMessageListBulkActions = ({
  activeMailbox,
  isMessageActionPending,
  isThreadActionPending,
  mailboxActions,
  mailboxProvider,
  runActionThreads,
  actionThreads,
  canSetImportance,
  canSetPlacement,
  sharedPlacement,
  canMarkRead,
  onSnooze,
}: {
  actionThreads: ThreadListEntry[];
  canSetImportance: boolean;
  canSetPlacement: boolean;
  isMessageActionPending: boolean;
  isThreadActionPending: boolean;
  sharedPlacement: boolean;
  canMarkRead: boolean;
  onSnooze: () => void;
  activeMailbox: MailboxCategory;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxProvider: MessageListProps["mailboxProvider"];
  runActionThreads: (
    action: (threads: ThreadListEntry[]) => void | Promise<void>,
    successMessage: (threads: ThreadListEntry[]) => string,
    options?: { closeActiveIfIncluded?: boolean }
  ) => Promise<void>;
}): MessageListBulkAction[] => {
  if (mailboxProvider === "api") {
    return [];
  }

  if (activeMailbox === "drafts") {
    return [
      {
        destructive: true,
        disabled: isMessageActionPending,
        icon: Delete02Icon,
        id: "delete-drafts",
        label: "Delete drafts",
        onSelect: async () => {
          await runActionThreads(
            mailboxActions.deleteDrafts,
            threadActionSuccessMessage.deleteDrafts
          );
        },
        promoted: true,
      },
    ];
  }

  const actions: MessageListBulkAction[] = [];
  const canSnoozeInMailbox =
    canSetPlacement &&
    !["drafts", "sent", "spam", "trash"].includes(activeMailbox);
  const allSnoozed =
    actionThreads.length > 0 &&
    actionThreads.every(
      (thread) =>
        thread.anchorMessage.snooze !== undefined &&
        isMailSnoozeLiveStatus(thread.anchorMessage.snooze.status)
    );
  if (canSnoozeInMailbox) {
    const returnToInbox =
      activeMailbox === "done" ||
      activeMailbox === "later" ||
      (allSnoozed &&
        actionThreads.every(
          (thread) => !thread.threadLabelIds.includes("INBOX")
        ));
    actions.push({
      disabled: isThreadActionPending,
      icon: returnToInbox ? InboxIcon : CheckmarkCircle02Icon,
      id: returnToInbox ? "return-threads-to-inbox" : "mark-threads-done",
      label: `${returnToInbox ? "Return to Inbox" : "Done"}${sharedPlacement ? " for everyone" : ""}`,
      onSelect: async () => {
        await runActionThreads(
          returnToInbox
            ? async (threads) => {
                const scheduled = threads.filter(
                  (thread) =>
                    thread.anchorMessage.snooze !== undefined &&
                    isMailSnoozeLiveStatus(thread.anchorMessage.snooze.status)
                );
                const ordinary = threads.filter(
                  (thread) => !scheduled.includes(thread)
                );
                if (scheduled.length > 0) {
                  await mailboxActions.applyThreadsSnooze(scheduled, {
                    kind: "return-now",
                  });
                }
                if (ordinary.length > 0) {
                  await mailboxActions.returnThreadsToInbox(ordinary);
                }
              }
            : mailboxActions.markThreadsDone,
          (threads) =>
            `${formatConversationCount(threads.length)} ${returnToInbox ? "returned to Inbox" : "marked Done"}.`
        );
      },
      promoted: true,
    });
  }
  const snoozeAction = getThreadsSnoozeAction(actionThreads);
  if (canSnoozeInMailbox && snoozeAction !== null) {
    actions.push({
      disabled: isThreadActionPending,
      icon: AlarmClockIcon,
      id: "snooze-threads",
      label: `${snoozeAction === "reschedule" ? "Change return time" : "Snooze"}${sharedPlacement ? " for everyone" : ""}`,
      onSelect: onSnooze,
      promoted: true,
    });
  }
  if (
    canSnoozeInMailbox &&
    allSnoozed &&
    actionThreads.every(
      (thread) => thread.anchorMessage.snooze?.status !== "returning"
    )
  ) {
    const keepInDone = actionThreads.every(
      (thread) =>
        thread.anchorMessage.snooze?.status === "active" &&
        !thread.threadLabelIds.includes("INBOX") &&
        thread.messages.every(
          (message) =>
            (message.threadInboxIncomingMessageIds?.length ?? 0) === 0
        )
    );
    actions.push({
      disabled: isThreadActionPending,
      icon: CancelCircleIcon,
      id: "cancel-thread-snoozes",
      label: `${keepInDone ? "Keep in Done" : "Cancel return"}${sharedPlacement ? " for everyone" : ""}`,
      onSelect: async () => {
        await runActionThreads(
          async (threads) => {
            await mailboxActions.applyThreadsSnooze(threads, {
              kind: "cancel",
            });
          },
          (threads) =>
            keepInDone
              ? `${formatConversationCount(threads.length)} kept in Done. Return canceled.`
              : `Return canceled for ${formatConversationCount(threads.length)}.`
        );
      },
    });
  }
  if (canSetImportance) {
    const important =
      actionThreads.length > 0 &&
      actionThreads.every((thread) => thread.isImportant);
    actions.push({
      icon: Flag01Icon,
      id: "toggle-importance",
      label: important ? "Mark as not important" : "Mark as important",
      onSelect: async () => {
        await runActionThreads(
          async (threads) => {
            await mailboxActions.setThreadsImportance(threads, !important);
          },
          (threads) =>
            `${formatConversationCount(threads.length)} marked as ${important ? "not important" : "important"}.`
        );
      },
      promoted: true,
    });
  }

  if (canMarkRead) {
    actions.push(
      {
        icon: MailOpen02Icon,
        id: "mark-threads-read",
        label: "Mark as Read",
        onSelect: async () => {
          await runActionThreads(
            mailboxActions.markThreadsAsRead,
            threadActionSuccessMessage.markRead
          );
        },
        promoted: true,
      },
      {
        icon: Mail01Icon,
        id: "mark-threads-unread",
        label: "Mark as Unread",
        onSelect: async () => {
          await runActionThreads(
            mailboxActions.markThreadsAsUnread,
            threadActionSuccessMessage.markUnread
          );
        },
        promoted: true,
      }
    );
  }

  if (
    mailboxProvider === "gmail" &&
    (activeMailbox === "inbox" || activeMailbox === "important")
  ) {
    actions.push({
      destructive: true,
      icon: Delete02Icon,
      id: "mark-threads-spam",
      label: "Mark as Spam",
      onSelect: async () => {
        await runActionThreads(
          mailboxActions.markThreadsAsSpam,
          threadActionSuccessMessage.markSpam,
          { closeActiveIfIncluded: true }
        );
      },
    });
  }

  if (mailboxProvider === "gmail" && activeMailbox === "spam") {
    actions.push({
      icon: Mail01Icon,
      id: "unmark-threads-spam",
      label: "Unmark as Spam",
      onSelect: async () => {
        await runActionThreads(
          mailboxActions.unmarkThreadsAsSpam,
          threadActionSuccessMessage.unmarkSpam,
          { closeActiveIfIncluded: true }
        );
      },
      promoted: true,
    });
  }

  if (mailboxProvider === "gmail" && activeMailbox !== "trash") {
    actions.push({
      destructive: true,
      icon: Delete01Icon,
      id: "move-threads-trash",
      label: "Move to Trash",
      onSelect: async () => {
        await runActionThreads(
          mailboxActions.moveThreadsToTrash,
          threadActionSuccessMessage.moveToTrash,
          { closeActiveIfIncluded: true }
        );
      },
      promoted: true,
    });
  }

  return actions;
};

type MessageListSelection = ReturnType<typeof useMessageListSelection>;

const useMessageListInteractions = ({
  actionMailboxProvider,
  activeThreadId,
  areSelectedLabelsPending,
  canFocusSearch,
  isSelecting,
  labelCatalog,
  labelMailboxActions,
  labelMailboxId,
  onFocusSearch,
  props,
  selection,
  suspendListHotkeys,
  threadedMessages,
  userLabels,
}: {
  actionMailboxProvider: MessageListProps["mailboxProvider"];
  activeThreadId: string | null;
  areSelectedLabelsPending: boolean;
  canFocusSearch: boolean;
  isSelecting: boolean;
  labelCatalog: readonly MailboxLabel[] | undefined;
  labelMailboxActions: MessageListProps["mailboxActions"] | null;
  labelMailboxId: string | null;
  onFocusSearch: () => void;
  props: MessageListProps;
  selection: MessageListSelection;
  suspendListHotkeys: boolean;
  threadedMessages: ThreadListEntry[];
  userLabels: readonly MailboxLabel[];
}) => {
  const [isBulkLabelsOpen, setIsBulkLabelsOpen] = useState(false);
  const [snoozeThreads, setSnoozeThreads] = useState<ThreadListEntry[]>([]);
  const actionThreads = getActionThreads(
    selection.selectedThreads,
    selection.focusedThread
  );
  const isBulkThreadActionPending = actionThreads.some((thread) => {
    const pendingActions =
      props.mailboxContextsByThreadId?.get(thread.threadId)?.pendingActions ??
      props.pendingActions;
    return pendingActions.isThreadActionPending(thread.threadId);
  });
  const isBulkMessageActionPending = actionThreads.some((thread) => {
    const pendingActions =
      props.mailboxContextsByThreadId?.get(thread.threadId)?.pendingActions ??
      props.pendingActions;
    return pendingActions.isMessageActionPending(thread.anchorMessage.id);
  });
  const isBulkActionPending =
    isBulkThreadActionPending || isBulkMessageActionPending;
  const canOpenBulkLabels =
    labelMailboxId !== null &&
    labelMailboxActions !== null &&
    actionMailboxProvider !== "api" &&
    props.activeMailbox !== "drafts" &&
    (labelCatalog === undefined || userLabels.length > 0);

  const runActionThreads = async (
    action: (threads: ThreadListEntry[]) => void | Promise<void>,
    successMessage: (threads: ThreadListEntry[]) => string,
    options?: { closeActiveIfIncluded?: boolean }
  ) => {
    const threads = getActionThreads(
      selection.selectedThreads,
      selection.focusedThread
    );
    if (threads.length === 0) {
      return;
    }
    if (
      props.mailboxContextsByThreadId !== undefined &&
      threads.some(
        (thread) =>
          props.mailboxContextsByThreadId?.has(thread.threadId) === false
      )
    ) {
      return;
    }

    try {
      const pending = action(threads);
      if (
        options?.closeActiveIfIncluded === true &&
        activeThreadId !== null &&
        threads.some((thread) => thread.threadId === activeThreadId)
      ) {
        props.onDeactivateActiveMessage();
      }
      await pending;
      toast.success(successMessage(threads));
    } catch (error) {
      toastError(error, {
        boundary: "bulk-actions",
        fallback: "Could not update messages.",
      });
    }
  };
  const openBulkLabels = () => {
    if (!canOpenBulkLabels) {
      return;
    }

    if (
      selection.selectedThreads.length === 0 &&
      selection.focusedThread !== null
    ) {
      selection.selectSingleThread(selection.focusedThread.threadId);
    }

    setIsBulkLabelsOpen(true);
  };
  const markKeyboardOpenedThreadRead = (thread: ThreadListEntry) => {
    const context = props.mailboxContextsByThreadId?.get(thread.threadId);
    if (
      selection.selectedThreadIds.size === 0 &&
      thread.unreadCount > 0 &&
      (props.mailboxContextsByThreadId
        ? context?.mailboxActions.canMarkRead === true
        : props.mailboxActions.canMarkRead)
    ) {
      void (async () => {
        try {
          await (
            context?.mailboxActions ?? props.mailboxActions
          ).markThreadAsRead(thread.threadId);
        } catch (error) {
          toastError(error, { boundary: "message-read-state" });
        }
      })();
    }
  };
  const openFocusedThread = () => {
    const thread = selection.focusedThread;
    if (thread !== null) {
      markKeyboardOpenedThreadRead(thread);
      if (props.activeMailbox !== "drafts") {
        props.onKeyboardOpenMessage?.();
      }
    }
    selection.openFocusedThread();
  };
  const activeThreadIndex =
    activeThreadId === null
      ? -1
      : threadedMessages.findIndex(
          (thread) => thread.threadId === activeThreadId
        );
  const openAdjacentThread = (offset: 1 | -1) => {
    const thread =
      activeThreadIndex === -1
        ? undefined
        : threadedMessages[activeThreadIndex + offset];
    if (thread === undefined) {
      return;
    }
    markKeyboardOpenedThreadRead(thread);
    props.onKeyboardOpenMessage?.();
    selection.openThread(thread);
  };

  const canMarkRead = actionThreads.every((thread) =>
    props.mailboxContextsByThreadId
      ? props.mailboxContextsByThreadId.get(thread.threadId)?.mailboxActions
          .canMarkRead === true
      : props.mailboxActions.canMarkRead
  );
  const hasActiveMessage = (props.activeMessageId?.trim() ?? "") !== "";
  const actionHotkeysEnabled =
    actionMailboxProvider !== "api" &&
    !hasActiveMessage &&
    !suspendListHotkeys &&
    props.activeMailbox !== "drafts";
  const listNavigationHotkeysEnabled =
    threadedMessages.length > 0 && !hasActiveMessage && !suspendListHotkeys;
  const bulkActions = buildMessageListBulkActions({
    actionThreads,
    activeMailbox: props.activeMailbox,
    canMarkRead,
    canSetImportance:
      actionThreads.every(
        (thread) =>
          (
            props.mailboxContextsByThreadId?.get(thread.threadId)
              ?.mailboxActions ?? props.mailboxActions
          ).canSetImportance
      ) && props.mailboxActions.canSetImportance,
    canSetPlacement:
      actionThreads.every(
        (thread) =>
          (
            props.mailboxContextsByThreadId?.get(thread.threadId)
              ?.mailboxActions ?? props.mailboxActions
          ).canSetPlacement
      ) && props.mailboxActions.canSetPlacement,
    isMessageActionPending: isBulkMessageActionPending,
    isThreadActionPending: isBulkThreadActionPending,
    mailboxActions: props.mailboxActions,
    mailboxProvider: actionMailboxProvider,
    onSnooze: () => {
      if (!isBulkThreadActionPending) {
        setSnoozeThreads(actionThreads);
      }
    },
    runActionThreads,
    sharedPlacement: actionThreads.some(
      (thread) =>
        (
          props.mailboxContextsByThreadId?.get(thread.threadId)
            ?.mailboxActions ?? props.mailboxActions
        ).placementScope === "shared"
    ),
  });

  useHotkeys(
    omitDisabledHotkeys(
      buildMessageListHotkeys({
        actionHotkeysEnabled,
        activeMailbox: props.activeMailbox,
        activeMessageId: props.activeMessageId,
        bulkActions,
        canMarkRead,
        canOpenBulkLabels,
        listNavigationHotkeysEnabled,
        mailboxActions: props.mailboxActions,
        mailboxProvider: actionMailboxProvider,
        onDeactivateActiveMessage: props.onDeactivateActiveMessage,
        openAdjacentThread,
        openBulkLabels,
        openFocusedThread,
        runActionThreads,
        selection,
        threadedMessages,
      })
    ),
    {
      ignoreInputs: true,
    }
  );

  const bulkLabels: MessageListBulkLabels | null = canOpenBulkLabels
    ? {
        isPending: false,
        labels: labelCatalog,
        mailboxId: labelMailboxId,
        onApply: async (updates) => {
          await labelMailboxActions.updateThreadsLabels(
            updates.map(({ id, ...changes }) => ({
              ...changes,
              threadId: id,
            }))
          );
        },
        onOpenChange: setIsBulkLabelsOpen,
        open: isBulkLabelsOpen,
        targets: selection.selectedThreads.map((thread) => ({
          id: thread.threadId,
          labelIds: thread.threadLabelIds,
        })),
      }
    : null;

  useMessageListCommands({
    actions: bulkActions,
    activeMailbox: props.activeMailbox,
    areLabelsPending: areSelectedLabelsPending,
    canFocusSearch,
    focusedSubject: selection.focusedThread?.subject ?? "",
    hasActiveMessage,
    hasFocusedThread: selection.focusedThread !== null,
    hasLabelTarget: labelMailboxId !== null && labelMailboxActions !== null,
    hasNextConversation:
      activeThreadIndex !== -1 &&
      activeThreadIndex < threadedMessages.length - 1,
    hasPreviousConversation: activeThreadIndex > 0,
    hasUserLabels: userLabels.length > 0,
    isPending: isBulkActionPending,
    isSelecting,
    loadedCount: threadedMessages.length,
    onClearSelection: selection.clearSelection,
    onFocusSearch,
    onOpenFocusedThread: openFocusedThread,
    onOpenLabels: openBulkLabels,
    onOpenNextConversation: () => {
      openAdjacentThread(1);
    },
    onOpenPreviousConversation: () => {
      openAdjacentThread(-1);
    },
    onSelectAll: () => {
      selection.toggleAllLoadedThreads(true);
    },
    onToggleFocusedSelection: selection.toggleFocusedThreadSelection,
    scopeKey: JSON.stringify([
      props.mailboxId,
      props.selectionScopeKey,
      props.activeMailbox,
      props.activeMessageId ?? null,
      props.searchQuery,
      selection.focusedThread?.threadId,
      actionThreads.map((thread) => thread.threadId).toSorted(),
    ]),
    selectedCount: selection.selectedThreads.length,
    supportsSelection: actionMailboxProvider !== "api",
  });
  const openThreadSnooze = useCallback((thread: ThreadListEntry) => {
    setSnoozeThreads([thread]);
  }, []);
  return {
    bulkActions,
    bulkLabels,
    handleClearSelection: selection.clearSelection,
    handleScrollListToTop: selection.scrollListToTop,
    handleToggleAllLoadedThreads: selection.toggleAllLoadedThreads,
    isBulkActionPending,
    openThreadSnooze,
    snoozeDialog: (
      <MailSnoozeDialog
        initial={
          snoozeThreads.length === 1
            ? snoozeThreads[0]?.anchorMessage.snooze
            : undefined
        }
        onApply={async (command, _expectedVersion, attempt) => {
          await props.mailboxActions.applyThreadsSnooze(
            snoozeThreads,
            command,
            attempt
          );
        }}
        onOpenChange={(open) => {
          if (!open) {
            setSnoozeThreads([]);
          }
        }}
        open={snoozeThreads.length > 0}
        preview={snoozeThreads.some((thread) =>
          isSandboxMailboxId(
            props.mailboxContextsByThreadId?.get(thread.threadId)?.mailboxId ??
              props.mailboxId
          )
        )}
        reschedule={getThreadsSnoozeAction(snoozeThreads) === "reschedule"}
        shared={snoozeThreads.some(
          (thread) =>
            (
              props.mailboxContextsByThreadId?.get(thread.threadId)
                ?.mailboxActions ?? props.mailboxActions
            ).placementScope === "shared"
        )}
      />
    ),
  };
};

export const MessageList = (props: MessageListProps) => {
  const mailboxSources = new Map<string, MessageListProps["mailboxProvider"]>();
  if (props.mailboxContextsByThreadId) {
    for (const context of props.mailboxContextsByThreadId.values()) {
      mailboxSources.set(context.mailboxId, context.mailboxProvider);
    }
  } else {
    mailboxSources.set(props.mailboxId, props.mailboxProvider);
  }
  const sourceEntries = [...mailboxSources];
  const labelQueries = useQueries({
    queries: sourceEntries.map(([mailboxId, mailboxProvider]) =>
      labelsQueryOptions(
        mailboxId,
        mailboxProvider !== "api" && mailboxId.trim() !== ""
      )
    ),
  });
  const labelQueryByMailboxId = new Map(
    sourceEntries.map(([mailboxId], index) => [mailboxId, labelQueries[index]])
  );
  const labelsByMailboxId = new Map(
    sourceEntries.map(([mailboxId], index) => [
      mailboxId,
      labelQueries[index]?.data ?? NO_LABELS,
    ])
  );
  const gmailLabels = labelsByMailboxId.get(props.mailboxId) ?? NO_LABELS;
  const {
    component: ScheduledSentRows,
    isPending: scheduledSentPending,
    queries: scheduledSentQueries,
  } = useScheduledSentRows(props.scheduledSentSources);
  const hasScheduledSent = (props.scheduledSentSources?.length ?? 0) > 0;
  const isPending = props.isPending || scheduledSentPending;
  const hideSentRows = hasScheduledSent && isPending;
  const flattenedMessages = useMemo(
    () => (hideSentRows ? [] : props.messages.flatMap((page) => page.messages)),
    [props.messages, hideSentRows]
  );
  const hasMailboxContexts = props.mailboxContextsByThreadId !== undefined;
  const threadedMessages = useMemo(
    () =>
      props.activeMailbox === "drafts"
        ? flattenedMessages.map((message) =>
            buildDraftListEntry(message, hasMailboxContexts)
          )
        : buildThreadListEntries(flattenedMessages),
    [flattenedMessages, hasMailboxContexts, props.activeMailbox]
  );
  // Rows highlight the opened message's thread in every mailbox, while list
  // actions do not target drafts.
  const rowActiveThreadId =
    flattenedMessages.find((message) => message.id === props.activeMessageId)
      ?.threadId ??
    ((props.activeThreadId?.trim() ?? "") === ""
      ? null
      : (props.activeThreadId ?? null));
  const activeThreadId =
    props.activeMailbox === "drafts" ||
    (props.activeMessageId?.trim() ?? "") === ""
      ? null
      : rowActiveThreadId;
  const selection = useMessageListSelection({
    activeMailbox: props.activeMailbox,
    activeThreadId,
    isPending,
    mailboxId: props.mailboxId,
    onActivateMessage: props.onActivateMessage,
    onDeactivateActiveMessage: props.onDeactivateActiveMessage,
    searchQuery: props.searchQuery,
    selectionScopeKey: props.selectionScopeKey,
    threadedMessages,
  });
  const actionThreads = getActionThreads(
    selection.selectedThreads,
    selection.focusedThread
  );
  const actionContexts = actionThreads.map((thread) =>
    props.mailboxContextsByThreadId?.get(thread.threadId)
  );
  let actionMailboxProvider = props.mailboxProvider;
  if (props.mailboxContextsByThreadId) {
    if (
      actionContexts.some(
        (context) => !context || context.mailboxProvider === "api"
      )
    ) {
      actionMailboxProvider = "api";
    } else if (
      actionContexts.some((context) => context?.mailboxProvider === "managed")
    ) {
      actionMailboxProvider = "managed";
    } else {
      actionMailboxProvider = "gmail";
    }
  }
  const singleSourceContext =
    props.mailboxContextsByThreadId &&
    actionContexts.length > 0 &&
    actionContexts.every(
      (context) =>
        context !== undefined &&
        context.mailboxId === actionContexts[0]?.mailboxId
    )
      ? actionContexts[0]
      : undefined;
  const labelMailboxId = props.mailboxContextsByThreadId
    ? (singleSourceContext?.mailboxId ?? null)
    : props.mailboxId;
  const labelMailboxActions = props.mailboxContextsByThreadId
    ? (singleSourceContext?.mailboxActions ?? null)
    : props.mailboxActions;
  const selectedLabelQuery =
    labelMailboxId === null
      ? undefined
      : labelQueryByMailboxId.get(labelMailboxId);
  const labelCatalog = selectedLabelQuery?.data;
  const areSelectedLabelsPending =
    selectedLabelQuery?.isPending === true && labelCatalog === undefined;
  const userLabels = (labelCatalog ?? []).filter(
    (label) => label.type === "user"
  );
  const [relatedSearch, setRelatedSearch] = useState<{
    pendingFrom: string | null;
    query: string;
    request: number;
    scope: string;
  } | null>(null);
  // Related emails come from one mailbox's prepared recent mail, so they are
  // offered only for a single mailbox whose rows open through the list path.
  const canFindRelated =
    props.searchMailboxes === undefined &&
    props.mailboxContextsByThreadId === undefined &&
    props.mailboxProvider !== "api" &&
    props.activeMailbox !== "drafts" &&
    !isSandboxMailboxId(props.mailboxId) &&
    props.mailboxId.trim() !== "";
  // Related results belong to the submitted words in this mailbox and folder;
  // changing any of them returns to the ordinary list.
  const relatedScope = `${props.mailboxId}:${props.activeMailbox}`;
  const committedQuery = props.searchQuery.trim();
  const committedScope = `${relatedScope}:${committedQuery}`;
  const activeRelatedSearch =
    canFindRelated && relatedSearch?.scope === committedScope
      ? relatedSearch
      : null;
  if (relatedSearch !== null) {
    if (
      !canFindRelated ||
      (activeRelatedSearch === null &&
        relatedSearch.pendingFrom !== committedScope)
    ) {
      setRelatedSearch(null);
    } else if (
      activeRelatedSearch !== null &&
      relatedSearch.pendingFrom !== null
    ) {
      setRelatedSearch({ ...relatedSearch, pendingFrom: null });
    }
  }
  const listContainerRef = useRef<HTMLDivElement>(null);
  const focusSearchRef = useRef<(() => void) | null>(null);
  const isListVisible = useElementVisible(listContainerRef);
  const isSelecting =
    selection.selectedThreadIds.size > 0 && actionMailboxProvider !== "api";
  const {
    bulkActions,
    bulkLabels,
    handleClearSelection,
    handleScrollListToTop,
    handleToggleAllLoadedThreads,
    isBulkActionPending,
    openThreadSnooze,
    snoozeDialog,
  } = useMessageListInteractions({
    actionMailboxProvider,
    activeThreadId,
    areSelectedLabelsPending,
    canFocusSearch: isListVisible,
    isSelecting,
    labelCatalog,
    labelMailboxActions,
    labelMailboxId,
    onFocusSearch: () => {
      focusSearchRef.current?.();
    },
    props,
    selection,
    suspendListHotkeys: activeRelatedSearch !== null,
    threadedMessages,
    userLabels,
  });

  const findRelated = (query: string) => {
    handleClearSelection();
    setRelatedSearch((previous) => ({
      pendingFrom: query === committedQuery ? null : committedScope,
      query,
      request: (previous?.request ?? 0) + 1,
      scope: `${relatedScope}:${query}`,
    }));
  };
  const committedRelatedQuery =
    canFindRelated &&
    props.hasPendingSources !== true &&
    !props.isRefreshing &&
    isPlainTextMailSearch(committedQuery)
      ? committedQuery
      : "";

  const scrollPaneKey =
    props.selectionScopeKey ??
    `${props.mailboxId}:${props.activeMailbox}:${props.searchQuery}`;

  return (
    <div
      className="@container relative flex min-h-0 flex-1 flex-col"
      ref={listContainerRef}
    >
      {snoozeDialog}
      <MessageListHeader
        onOpenSidebar={props.onOpenSidebar}
        search={
          <MessageListSearch
            focusSearchRef={focusSearchRef}
            isRefreshing={props.isRefreshing}
            mailboxId={props.mailboxId}
            mailboxProvider={props.mailboxProvider}
            onFindRelated={canFindRelated ? findRelated : undefined}
            onRefresh={props.onRefresh}
            onScrollToTop={handleScrollListToTop}
            onSearch={(query) => {
              setRelatedSearch(null);
              props.onSearch(query);
            }}
            searchQuery={props.searchQuery}
            searchMailboxes={props.searchMailboxes}
          />
        }
      />

      {props.headerAddon !== undefined && props.headerAddon !== null && (
        <div className="px-2 pb-2 empty:hidden @sm:px-4">
          {props.headerAddon}
        </div>
      )}
      {props.listNotices !== undefined && props.listNotices !== null && (
        <div className="px-2 pb-2 empty:hidden @sm:px-4">
          {props.listNotices}
        </div>
      )}

      {activeRelatedSearch === null ? (
        <div className="flex min-h-0 flex-1 flex-col" key={scrollPaneKey}>
          <MessageListScrollPane
            activeThreadId={rowActiveThreadId}
            emptyAction={
              committedRelatedQuery === "" ? null : (
                <Button
                  onClick={() => {
                    findRelated(committedRelatedQuery);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Find related emails
                </Button>
              )
            }
            gmailLabels={gmailLabels}
            gmailLabelsByMailboxId={labelsByMailboxId}
            isPending={isPending}
            leadingRows={
              !isPending && ScheduledSentRows && props.scheduledSentSources ? (
                <ScheduledSentRows
                  queries={scheduledSentQueries}
                  sources={props.scheduledSentSources}
                />
              ) : null
            }
            list={props}
            onKeyboardOpenMessage={props.onKeyboardOpenMessage}
            onThreadSnooze={openThreadSnooze}
            selection={selection}
            showSelectionTray={isSelecting}
            threadedMessages={threadedMessages}
          />
        </div>
      ) : (
        <RelatedEmails
          active={isListVisible}
          activeThreadId={rowActiveThreadId}
          mailboxId={props.mailboxId}
          onClose={() => {
            setRelatedSearch(null);
          }}
          onOpen={props.onActivateMessage}
          onRetry={() => {
            setRelatedSearch((previous) =>
              previous === null
                ? null
                : { ...previous, request: previous.request + 1 }
            );
          }}
          submitted={activeRelatedSearch}
        />
      )}

      <MessageListSelectionTray>
        {isSelecting && activeRelatedSearch === null ? (
          <MessageListSelectionToolbar
            actions={bulkActions}
            areTargetsReady={
              selection.selectedThreads.length ===
              selection.selectedThreadIds.size
            }
            allSelected={selection.allSelected}
            disabled={false}
            indeterminate={selection.selectionIndeterminate}
            itemLabelPlural={
              props.activeMailbox === "drafts" ? "drafts" : "conversations"
            }
            labels={bulkLabels}
            onClearSelection={handleClearSelection}
            onToggleAll={handleToggleAllLoadedThreads}
            pending={isBulkActionPending}
            selectedCount={selection.selectedThreadIds.size}
          />
        ) : null}
      </MessageListSelectionTray>
    </div>
  );
};

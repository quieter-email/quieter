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
import { mailFeatures } from "@quieter/app/env";
import {
  omitDisabledHotkeys,
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import {
  isCharacterShortcut,
  KEYBOARD_SHORTCUTS,
} from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import { beginMailActionFeedback } from "@quieter/app/features/mailbox/components/mail-action-undo";
import type {
  MailActionKind,
  MailUndoTicket,
} from "@quieter/app/features/mailbox/components/mail-action-undo";
import { getPlacementLimitReason } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import type { BulkConversationOutcome } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import {
  useMailboxSearchActions,
  useMailListScope,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type { MixedMailScope } from "@quieter/app/features/mailbox/domain/unified-inbox";
import { MessageListHeader } from "@quieter/app/features/message-list/components/message-list-header";
import { MessageListScrollPane } from "@quieter/app/features/message-list/components/message-list-scroll-pane";
import {
  MessageListSelectionToolbar,
  MessageListSelectionTray,
} from "@quieter/app/features/message-list/components/message-list-selection-toolbar";
import type {
  MessageListBulkAction,
  MessageListBulkLabels,
  MessageListMatchingLabels,
  MessageListProps,
  ReaderNavigation,
} from "@quieter/app/features/message-list/components/message-list-types";
import { useMessageListSelection } from "@quieter/app/features/message-list/components/use-message-list-selection";
import { MessageListSearch } from "@quieter/app/features/message-search/components/message-list-search";
import { RelatedEmails } from "@quieter/app/features/message-search/components/related-emails";
import { isPlainTextMailSearch } from "@quieter/app/features/message-search/state/message-list-search-state";
import { useSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { useElementVisible } from "@quieter/app/lib/use-element-visible";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type { BulkMailAction } from "@quieter/mail/bulk-jobs";
import {
  getSnippetFieldLabel,
  getSnippetMarkers,
} from "@quieter/mail/compose/schema";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import {
  getMailConversationFolder,
  getConversationPlacementCategory,
  isIncomingConversationMessage,
  DISCARDED_MAIL_DAYS,
} from "@quieter/mail/messages";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { useHotkey, useHotkeys } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

import { MailSnoozePopover } from "../../mailbox/components/mail-snooze-popover";
import { getMailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import type { MailSnoozeAction } from "../../mailbox/domain/mail-snooze";
import { ScheduledSentRows } from "../../scheduled-send/components/scheduled-sent-rows";
import { useScheduledSentRows } from "../../scheduled-send/components/use-scheduled-sent-rows";
import {
  bulkMailActionNeedsReview,
  bulkMailFolderNames,
  getBulkMailFolder,
} from "../domain/bulk-mail-jobs";
import type { BulkMailFolder } from "../domain/bulk-mail-jobs";
import { getInboxQuickFilterCounts } from "../domain/inbox-quick-filters";
import { BulkMailActivity, BulkMailActivityButton } from "./bulk-mail-activity";
import { useBulkMailActivity } from "./use-bulk-mail-activity";
import { useBulkMailJobs } from "./use-bulk-mail-jobs";
import type { InboxRowLayout } from "./use-inbox-row-motion";
import { useMessageListCommands } from "./use-message-list-commands";
import { useReaderNavigation } from "./use-reader-navigation";

const buildDraftListEntry = (
  message: MessageListItem,
  useScopedThreadId: boolean
): ThreadListEntry => {
  let preview = message.snippet?.trim() ?? "";
  for (const { start, end, key } of getSnippetMarkers(preview).toReversed()) {
    preview = `${preview.slice(0, start)}[${getSnippetFieldLabel(key)}]${preview.slice(end)}`;
  }
  return {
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
    preview,
    subject: message.subject?.trim() ?? "(No subject)",
    threadId: useScopedThreadId
      ? message.threadId
      : (message.draftId ?? message.id),
    threadLabelIds: message.threadLabelIds ?? message.labelIds ?? [],
    unreadCount: 0,
  };
};

const NO_LABELS: MailboxLabel[] = [];
const listPlacementShortcut = KEYBOARD_SHORTCUTS.find(
  (shortcut) => shortcut.id === "list-done" && "keys" in shortcut
);

const formatConversationCount = (count: number) =>
  `${count} ${count === 1 ? "conversation" : "conversations"}`;

/**
 * One source of truth for action feedback, so a menu click and its keyboard
 * shortcut always confirm the same thing.
 */
const threadActionSuccessMessage = {
  deleteDrafts: (threads: ThreadListEntry[]) =>
    `${threads.length} ${threads.length === 1 ? "draft" : "drafts"} deleted.`,
  deletePermanently: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} deleted permanently.`,
  markRead: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} marked as Read.`,
  markUnread: (threads: ThreadListEntry[]) =>
    `${formatConversationCount(threads.length)} marked as Unread.`,
} as const;

type MessageListHotkeyContext = {
  navigation: ReaderNavigation;
  actionHotkeysEnabled: boolean;
  bulkActions: MessageListBulkAction[];
  canOpenBulkLabels: boolean;
  activeMessageId: string | null | undefined;
  listNavigationHotkeysEnabled: boolean;
  onDeactivateActiveMessage: MessageListProps["onDeactivateActiveMessage"];
  openBulkLabels: () => void;
  openFocusedThread: () => void;
  selection: ReturnType<typeof useMessageListSelection>;
  threadedMessages: ThreadListEntry[];
};

const buildMessageListHotkeys = (
  context: MessageListHotkeyContext
): {
  callback: (event: KeyboardEvent) => void;
  hotkey: HotkeyChord;
  options: { enabled: boolean };
}[] => [
  {
    callback: (event: KeyboardEvent) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      if ((context.activeMessageId?.trim() ?? "") !== "") {
        context.navigation.onNext?.();
        return;
      }
      context.selection.focusThreadByOffset(1);
    },
    hotkey: "J",
    options: {
      enabled:
        context.navigation.position !== undefined ||
        context.threadedMessages.length > 0,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      if ((context.activeMessageId?.trim() ?? "") !== "") {
        context.navigation.onPrevious?.();
        return;
      }
      context.selection.focusThreadByOffset(-1);
    },
    hotkey: "K",
    options: {
      enabled:
        context.navigation.position !== undefined ||
        context.threadedMessages.length > 0,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (!claimAppShortcut(event)) {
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
        (control !== null && !control.matches("[data-message-row-trigger]")) ||
        !claimAppShortcut(event)
      ) {
        return;
      }
      context.openFocusedThread();
    },
    hotkey: "Enter",
    options: {
      enabled: context.listNavigationHotkeysEnabled,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      context.selection.toggleFocusedThreadSelection();
    },
    hotkey: "X",
    options: {
      enabled:
        context.listNavigationHotkeysEnabled &&
        context.selection.canSelectFocusedThread,
    },
  },
  {
    callback: (event: KeyboardEvent) => {
      if (!claimAppShortcut(event)) {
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
      if (!claimAppShortcut(event)) {
        return;
      }
      context.openBulkLabels();
    },
    hotkey: "L",
    options: {
      enabled: context.actionHotkeysEnabled && context.canOpenBulkLabels,
    },
  },
  ...context.bulkActions.flatMap(({ disabled, onSelect, shortcutId }) => {
    if (
      !context.actionHotkeysEnabled ||
      shortcutId === "list-done" ||
      disabled === true ||
      !onSelect
    ) {
      return [];
    }
    const shortcut = KEYBOARD_SHORTCUTS.find(({ id }) => id === shortcutId);
    if (shortcut?.scope !== "message-list") {
      return [];
    }
    return shortcut.keys.map((hotkey) => ({
      callback: (event: KeyboardEvent) => {
        if (claimAppShortcut(event)) {
          void onSelect();
        }
      },
      hotkey,
      options: { enabled: true },
    }));
  }),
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
  keepOpenOnPlacement,
  isMessageActionPending,
  isThreadActionPending,
  mailboxActions,
  mailboxContextsByThreadId,
  mailboxProvider,
  runActionThreads,
  actionThreads,
  canDeletePermanently,
  canSetImportance,
  canSetPlacement,
  canMoveToInbox,
  canMoveToSpam,
  canMoveToTrash,
  sharedPlacement,
  canMarkRead,
  onDelete,
  onSnooze,
}: {
  actionThreads: ThreadListEntry[];
  canDeletePermanently: boolean;
  canSetImportance: boolean;
  canSetPlacement: boolean;
  canMoveToInbox: boolean;
  canMoveToSpam: boolean;
  canMoveToTrash: boolean;
  isMessageActionPending: boolean;
  isThreadActionPending: boolean;
  sharedPlacement: boolean;
  canMarkRead: boolean;
  onDelete: (threads: ThreadListEntry[]) => void;
  onSnooze: () => void;
  activeMailbox: MailboxCategory;
  keepOpenOnPlacement: boolean;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxContextsByThreadId: MessageListProps["mailboxContextsByThreadId"];
  mailboxProvider: MessageListProps["mailboxProvider"];
  runActionThreads: (
    action: (
      threads: ThreadListEntry[],
      undo: MailUndoTicket[]
    ) => Promise<BulkConversationOutcome | undefined> | Promise<void>,
    feedback: MailActionKind | ((threads: ThreadListEntry[]) => string),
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
        onSelect: () => {
          onDelete(actionThreads);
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
    const placementThreads = returnToInbox
      ? actionThreads.filter(
          (thread) =>
            thread.anchorMessage.snooze === undefined ||
            !isMailSnoozeLiveStatus(thread.anchorMessage.snooze.status)
        )
      : actionThreads;
    const byMailbox = new Map<string | undefined, ThreadListEntry[]>();
    for (const thread of placementThreads) {
      const mailboxId = mailboxContextsByThreadId?.get(
        thread.threadId
      )?.mailboxId;
      const selected = byMailbox.get(mailboxId) ?? [];
      selected.push(thread);
      byMailbox.set(mailboxId, selected);
    }
    const disabledReason = Array.from(
      byMailbox.values(),
      getPlacementLimitReason
    ).find((reason) => reason !== null);
    actions.push({
      disabled: isThreadActionPending || disabledReason !== undefined,
      disabledReason,
      icon: returnToInbox ? InboxIcon : CheckmarkCircle02Icon,
      id: returnToInbox ? "return-threads-to-inbox" : "mark-threads-done",
      label: `${returnToInbox ? "Return to Inbox" : "Done"}${sharedPlacement ? " for everyone" : ""}`,
      onSelect: async () => {
        await runActionThreads(
          returnToInbox
            ? async (threads, undo) => {
                const scheduled = threads.filter(
                  (thread) =>
                    thread.anchorMessage.snooze !== undefined &&
                    isMailSnoozeLiveStatus(thread.anchorMessage.snooze.status)
                );
                const ordinary = threads.filter(
                  (thread) => !scheduled.includes(thread)
                );
                // Undo cannot restore returned snoozes.
                const placementUndo = scheduled.length === 0 ? undo : undefined;
                const [snooze, placement] = await Promise.allSettled([
                  scheduled.length === 0
                    ? undefined
                    : mailboxActions.applyThreadsSnooze(scheduled, {
                        kind: "return-now",
                      }),
                  ordinary.length === 0
                    ? undefined
                    : mailboxActions.returnThreadsToInbox(
                        ordinary,
                        placementUndo
                      ),
                ]);
                const failure = [snooze, placement].find(
                  (part) => part.status === "rejected"
                );
                if (
                  failure !== undefined &&
                  (ordinary.length === 0 ||
                    scheduled.length === 0 ||
                    (snooze.status === "rejected" &&
                      placement.status === "rejected"))
                ) {
                  throw failure.reason instanceof Error
                    ? failure.reason
                    : new Error("Could not return conversations to Inbox.", {
                        cause: failure.reason,
                      });
                }
                const result =
                  placement.status === "fulfilled"
                    ? placement.value
                    : undefined;
                const snoozeResult =
                  snooze.status === "fulfilled" ? snooze.value : undefined;
                return {
                  appliedThreadIds: [
                    ...(snooze.status === "fulfilled"
                      ? (snoozeResult?.appliedThreadIds ??
                        scheduled.map(({ threadId }) => threadId))
                      : []),
                    ...(placement.status === "fulfilled"
                      ? (result?.appliedThreadIds ??
                        ordinary.map(({ threadId }) => threadId))
                      : []),
                  ],
                  failed:
                    (snooze.status === "rejected"
                      ? scheduled.length
                      : (snoozeResult?.failed ?? 0)) +
                    (placement.status === "rejected"
                      ? ordinary.length
                      : (result?.failed ?? 0)),
                  queuedJobs: result?.queuedJobs,
                  uncertain:
                    (result?.uncertain ?? 0) + (snoozeResult?.uncertain ?? 0),
                };
              }
            : mailboxActions.markThreadsDone,
          returnToInbox ? "inbox" : "done",
          {
            closeActiveIfIncluded:
              !keepOpenOnPlacement &&
              activeMailbox === (returnToInbox ? "done" : "inbox"),
          }
        );
      },
      promoted: true,
      shortcutId: "list-done",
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
          async (threads) =>
            (await mailboxActions.applyThreadsSnooze(threads, {
              kind: "cancel",
            })) ?? undefined,
          (threads) =>
            keepInDone
              ? `${formatConversationCount(threads.length)} kept in Done. Return canceled.`
              : `Return canceled for ${formatConversationCount(threads.length)}.`
        );
      },
    });
  }
  const eligibleImportanceThreads = actionThreads.filter(
    ({ anchorMessage, messages }) =>
      anchorMessage.threadHasIncoming ??
      messages.some(isIncomingConversationMessage)
  );
  if (canSetImportance && eligibleImportanceThreads.length > 0) {
    const important = eligibleImportanceThreads.every(
      (thread) => thread.isImportant
    );
    actions.push({
      disabled: isThreadActionPending,
      icon: Flag01Icon,
      id: "toggle-importance",
      label: important ? "Mark as not important" : "Mark as important",
      onSelect: async () => {
        await runActionThreads(
          async (threads) =>
            (await mailboxActions.setThreadsImportance(threads, !important)) ??
            undefined,
          (threads) =>
            `${formatConversationCount(threads.length)} marked as ${important ? "not important" : "important"}.`
        );
      },
      promoted: true,
      shortcutId: "list-important",
    });
  }

  if (canMarkRead) {
    actions.push(
      {
        disabled: isThreadActionPending,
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
        shortcutId: "list-mark-read",
      },
      {
        disabled: isThreadActionPending,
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
        shortcutId: "list-mark-unread",
      }
    );
  }

  if (
    canMoveToSpam &&
    (activeMailbox === "inbox" || activeMailbox === "important") &&
    actionThreads.every(
      ({ anchorMessage }) =>
        getMailConversationFolder(anchorMessage) === "active"
    )
  ) {
    actions.push({
      destructive: true,
      disabled: isThreadActionPending,
      icon: Delete02Icon,
      id: "mark-threads-spam",
      label: "Mark as Spam",
      onSelect: async () => {
        await runActionThreads(mailboxActions.markThreadsAsSpam, "mark-spam", {
          closeActiveIfIncluded: true,
        });
      },
      shortcutId: "list-spam",
    });
  }

  const allInFolder = (folder: "trash" | "spam") =>
    actionThreads.length > 0 &&
    actionThreads.every(
      ({ anchorMessage }) => getMailConversationFolder(anchorMessage) === folder
    );
  const allInTrash = allInFolder("trash");
  const allInSpam = allInFolder("spam");
  if (canMoveToInbox && (allInTrash || allInSpam)) {
    const managedLabel = allInTrash ? "Restore from Trash" : "Unmark as Spam";
    const managedFeedback = allInTrash ? "restore-trash" : "unmark-spam";
    actions.push({
      disabled: isThreadActionPending,
      icon: InboxIcon,
      id: allInTrash ? "restore-threads-trash" : "unmark-threads-spam",
      label: mailboxProvider === "managed" ? managedLabel : "Move to Inbox",
      onSelect: async () => {
        await runActionThreads(
          allInTrash
            ? mailboxActions.untrashThreads
            : mailboxActions.unmarkThreadsAsSpam,
          mailboxProvider === "managed" ? managedFeedback : "move-to-inbox",
          { closeActiveIfIncluded: true }
        );
      },
      promoted: true,
    });
  }

  if (canMoveToTrash && activeMailbox !== "trash" && !allInTrash) {
    actions.push({
      destructive: true,
      disabled: isThreadActionPending,
      icon: Delete01Icon,
      id: "move-threads-trash",
      label: "Move to Trash",
      onSelect: async () => {
        await runActionThreads(mailboxActions.moveThreadsToTrash, "trash", {
          closeActiveIfIncluded: true,
        });
      },
      promoted: true,
      shortcutId: "list-trash",
    });
  }
  if (canDeletePermanently && (allInTrash || allInSpam)) {
    actions.push({
      destructive: true,
      disabled: isThreadActionPending,
      icon: Delete01Icon,
      id: "delete-threads-permanently",
      label: "Delete permanently",
      onSelect: () => {
        onDelete(actionThreads);
      },
      promoted: allInTrash,
    });
  }

  return actions;
};

const getRecoveryFolderReason = (
  folder: BulkMailFolder,
  canDeletePermanently: boolean
) =>
  `Only ${canDeletePermanently ? "restoring and deleting work" : "restoring works"} for all matching messages in ${bulkMailFolderNames[folder]}.`;

const buildMatchingBulkActions = ({
  canQuarantine,
  folder,
  mailboxActions,
  mailboxProvider,
  onRun,
  pending,
}: {
  canQuarantine: boolean;
  folder: BulkMailFolder;
  mailboxActions: MessageListProps["mailboxActions"];
  mailboxProvider: "gmail" | "managed";
  onRun: (action: BulkMailAction) => void;
  pending: boolean;
}): MessageListBulkAction[] => {
  const actions: MessageListBulkAction[] = [];
  const shared =
    mailboxActions.placementScope === "shared" ? " for everyone" : "";
  const recoveryFolder = folder === "spam" || folder === "trash";
  const recoveryReason = recoveryFolder
    ? `${getRecoveryFolderReason(folder, mailboxActions.canDeletePermanently)} Select loaded conversations instead.`
    : undefined;

  if (
    mailboxActions.canSetPlacement &&
    !["sent", "spam", "trash"].includes(folder)
  ) {
    const returnToInbox = folder === "done";
    actions.push({
      disabled: pending,
      icon: returnToInbox ? InboxIcon : CheckmarkCircle02Icon,
      id: returnToInbox ? "return-threads-to-inbox" : "mark-threads-done",
      label: `${returnToInbox ? "Return to Inbox" : "Done"}${shared}`,
      onSelect: () => {
        onRun({ kind: returnToInbox ? "return-to-inbox" : "done" });
      },
      promoted: true,
      shortcutId: "list-done",
    });
  }
  if (mailboxActions.canSetImportance && folder !== "sent" && !recoveryFolder) {
    actions.push({
      disabled: pending,
      icon: Flag01Icon,
      id: "toggle-importance",
      label: "Mark as important",
      onSelect: () => {
        onRun({ kind: "mark-important" });
      },
      shortcutId: "list-important",
    });
  }
  if (mailboxActions.canMarkRead) {
    actions.push(
      {
        disabled: pending || recoveryFolder,
        disabledReason: recoveryReason,
        icon: MailOpen02Icon,
        id: "mark-threads-read",
        label: "Mark as Read",
        onSelect: () => {
          onRun({ kind: "mark-read" });
        },
        promoted: !recoveryFolder,
        shortcutId: "list-mark-read",
      },
      {
        disabled: pending || recoveryFolder,
        disabledReason: recoveryReason,
        icon: Mail01Icon,
        id: "mark-threads-unread",
        label: "Mark as Unread",
        onSelect: () => {
          onRun({ kind: "mark-unread" });
        },
        promoted: !recoveryFolder,
        shortcutId: "list-mark-unread",
      }
    );
  }
  if (mailboxActions.canMoveToSpam && folder === "inbox") {
    actions.push({
      destructive: true,
      disabled: pending || !canQuarantine,
      disabledReason: canQuarantine
        ? undefined
        : "Only mailbox managers can mark all matching messages as Spam.",
      icon: Delete02Icon,
      id: "mark-threads-spam",
      label: "Mark as Spam",
      onSelect: () => {
        onRun({ kind: "move-spam" });
      },
      shortcutId: "list-spam",
    });
  }
  if (mailboxActions.canMoveToInbox && recoveryFolder) {
    const managedLabel =
      folder === "trash" ? "Restore from Trash" : "Unmark as Spam";
    actions.push({
      disabled: pending,
      icon: InboxIcon,
      id: folder === "trash" ? "restore-threads-trash" : "unmark-threads-spam",
      label: mailboxProvider === "managed" ? managedLabel : "Move to Inbox",
      onSelect: () => {
        onRun({ kind: "restore" });
      },
      promoted: true,
    });
  }
  if (mailboxActions.canDeletePermanently && recoveryFolder) {
    actions.push({
      destructive: true,
      disabled: pending,
      icon: Delete01Icon,
      id: "delete-threads-permanently",
      label: "Delete permanently",
      onSelect: () => {
        onRun({ kind: "delete-permanently" });
      },
      promoted: folder === "trash",
    });
  }
  if (mailboxActions.canMoveToTrash && folder !== "trash") {
    const trashDisabledReason =
      recoveryReason ??
      (canQuarantine
        ? undefined
        : "Only mailbox managers can move all matching messages to Trash.");
    actions.push({
      destructive: true,
      disabled: pending || trashDisabledReason !== undefined,
      disabledReason: trashDisabledReason,
      icon: Delete01Icon,
      id: "move-threads-trash",
      label: "Move to Trash",
      onSelect: () => {
        onRun({ kind: "move-trash" });
      },
      promoted: trashDisabledReason === undefined,
      shortcutId: "list-trash",
    });
  }
  return actions;
};

type MessageListSelection = ReturnType<typeof useMessageListSelection>;

type MessageListMatchingScope = {
  canManageLabels: boolean;
  canQuarantine: boolean;
  folder: BulkMailFolder;
  mailboxProvider: "gmail" | "managed";
  preparePending: boolean;
  submitPrepare: ReturnType<typeof useBulkMailJobs>["submitPrepare"];
  unavailableReason: string | null;
};

const describeMatchingScope = (folder: BulkMailFolder, searchQuery: string) => {
  const folderName = bulkMailFolderNames[folder];
  if (searchQuery.trim() !== "") {
    return {
      matchingDescription: `Every search result in ${folderName}, including mail that isn't loaded`,
      matchingLabel: "All results",
    };
  }
  return {
    matchingDescription: `Every message in ${folderName}, including mail that isn't loaded`,
    matchingLabel: folder === "all" ? "All mail" : `All in ${folderName}`,
  };
};

const useMessageListInteractions = ({
  actionMailboxProvider,
  activeThreadId,
  areSelectedLabelsPending,
  canFocusSearch,
  mixedScope,
  isSelecting,
  labelCatalog,
  labelMailboxActions,
  labelMailboxId,
  listContainerRef,
  matchingScope,
  navigation,
  openFocusedThread,
  onFocusSearch,
  onOpenBulkActivity,
  onViewBulkJob,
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
  mixedScope: MixedMailScope | undefined;
  isSelecting: boolean;
  labelCatalog: readonly MailboxLabel[] | undefined;
  labelMailboxActions: MessageListProps["mailboxActions"] | null;
  labelMailboxId: string | null;
  listContainerRef: RefObject<HTMLDivElement | null>;
  matchingScope: MessageListMatchingScope | null;
  navigation: ReaderNavigation;
  openFocusedThread: () => void;
  onFocusSearch: () => void;
  onOpenBulkActivity?: () => void;
  onViewBulkJob: (job: { id: string; mailboxId: string }) => Promise<void>;
  props: MessageListProps;
  selection: MessageListSelection;
  suspendListHotkeys: boolean;
  threadedMessages: ThreadListEntry[];
  userLabels: readonly MailboxLabel[];
}) => {
  const [isBulkLabelsOpen, setIsBulkLabelsOpen] = useState(false);
  const [snoozeThreads, setSnoozeThreads] = useState<ThreadListEntry[]>([]);
  // The row index where Snooze opened, so focus can land on the row that replaces a snoozed one.
  const snoozeRowIndexRef = useRef<string | null>(null);
  const findSnoozeRow = (threads: readonly ThreadListEntry[]) => {
    for (const thread of threads) {
      const row = listContainerRef.current?.querySelector<HTMLElement>(
        `li[data-thread-id="${CSS.escape(thread.threadId)}"]`
      );
      if (row) {
        return row;
      }
    }
    return null;
  };
  const openSnooze = (threads: ThreadListEntry[]) => {
    snoozeRowIndexRef.current = findSnoozeRow(threads)?.dataset.index ?? null;
    setSnoozeThreads(threads);
  };
  const actionThreads = getActionThreads(
    selection.selectedThreads,
    selection.focusedThread
  );
  const hasDraftTargets = actionThreads.some(
    ({ anchorMessage }) => anchorMessage.draftId !== undefined
  );
  const hasConversationTargets = actionThreads.some(
    ({ anchorMessage }) => anchorMessage.draftId === undefined
  );
  const mixedDraftSelection = hasDraftTargets && hasConversationTargets;
  let actionMailbox = props.activeMailbox;
  if (hasDraftTargets) {
    actionMailbox = "drafts";
  } else if (mixedScope !== undefined && actionThreads.length > 0) {
    const folders = new Set(
      actionThreads.map(({ anchorMessage, messages, threadLabelIds }) =>
        getConversationPlacementCategory(
          anchorMessage.threadHasIncoming ??
            messages.some(isIncomingConversationMessage),
          threadLabelIds
        )
      )
    );
    const [folder] = folders;
    actionMailbox =
      folders.size === 1 && folder !== undefined ? folder : "sent";
  }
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
  const allMatching =
    matchingScope !== null &&
    matchingScope.unavailableReason === null &&
    selection.allMatching;
  const isMatchingPreparePending = allMatching && matchingScope.preparePending;
  let matchingLabelsDisabledReason: string | null = null;
  if (allMatching) {
    if (matchingScope.folder === "spam" || matchingScope.folder === "trash") {
      matchingLabelsDisabledReason = getRecoveryFolderReason(
        matchingScope.folder,
        props.mailboxActions.canDeletePermanently
      );
    } else if (!matchingScope.canManageLabels) {
      matchingLabelsDisabledReason = "Only mailbox managers can change labels.";
    }
  }
  const canOpenBulkLabels =
    labelMailboxId !== null &&
    labelMailboxActions !== null &&
    actionMailboxProvider !== "api" &&
    actionMailbox !== "drafts" &&
    matchingLabelsDisabledReason === null &&
    !isMatchingPreparePending &&
    (labelCatalog === undefined || userLabels.length > 0);

  const runActionThreads = async (
    action: (
      threads: ThreadListEntry[],
      undo: MailUndoTicket[]
    ) => Promise<BulkConversationOutcome | undefined> | Promise<void>,
    feedback: MailActionKind | ((threads: ThreadListEntry[]) => string),
    options?: { closeActiveIfIncluded?: boolean; threads?: ThreadListEntry[] }
  ) => {
    const threads = options?.threads ?? actionThreads;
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

    const submittedSelection = selection.selectionIdentity;
    const undo: MailUndoTicket[] = [];
    const finish =
      typeof feedback === "string"
        ? beginMailActionFeedback({
            count: threads.length,
            kind: feedback,
            undo,
          })
        : null;
    try {
      const pending = action(threads, undo);
      if (
        options?.closeActiveIfIncluded === true &&
        activeThreadId !== null &&
        threads.some(({ threadId }) => threadId === activeThreadId)
      ) {
        props.onDeactivateActiveMessage();
      }
      const result = await pending;
      const jobs = result?.queuedJobs ?? [];
      if (jobs.length > 0) {
        if (result?.failed === 0 && result.uncertain === 0) {
          selection.clearSelectionIfUnchanged(submittedSelection);
        }
        for (const job of jobs) {
          toast.message("Updating selected conversations in the background.", {
            action: {
              label: "View activity",
              onClick: () => {
                void onViewBulkJob(job);
              },
            },
            id: `bulk-mail-job:${job.mailboxId}:${job.id}`,
          });
        }
      }
      const appliedIds =
        result === undefined ? undefined : new Set(result.appliedThreadIds);
      const applied =
        appliedIds === undefined
          ? threads
          : threads.filter(({ threadId }) => appliedIds.has(threadId));
      if (finish !== null) {
        finish({
          applied: applied.length,
          failed: result?.failed,
          uncertain: result?.uncertain,
        });
        return;
      }
      if (applied.length > 0 && typeof feedback === "function") {
        toast.success(feedback(applied));
      }
      if (result !== undefined && result.failed > 0) {
        toast.error(
          `Could not update ${formatConversationCount(result.failed)}.`
        );
      }
      if (result !== undefined && result.uncertain > 0) {
        toast.info(
          `Still confirming ${formatConversationCount(result.uncertain)}. Refresh before trying again.`
        );
      }
    } catch (error) {
      const copy = {
        boundary: "bulk-actions",
        fallback: "Could not update messages.",
      };
      if (finish === null) {
        toastError(error, copy);
      } else {
        finish({ error: { ...copy, cause: error } });
      }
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
  const canMarkRead = actionThreads.every((thread) =>
    props.mailboxContextsByThreadId
      ? props.mailboxContextsByThreadId.get(thread.threadId)?.mailboxActions
          .canMarkRead === true
      : props.mailboxActions.canMarkRead
  );
  const hasActiveMessage = (props.activeMessageId?.trim() ?? "") !== "";
  const canUseListHotkeys = !suspendListHotkeys && actionMailbox !== "drafts";
  const canUseListActions =
    actionMailboxProvider !== "api" && canUseListHotkeys;
  const actionHotkeysEnabled = canUseListActions && !hasActiveMessage;
  const listNavigationHotkeysEnabled =
    threadedMessages.length > 0 && !hasActiveMessage && !suspendListHotkeys;
  const canMove = (
    capability:
      | "canDeletePermanently"
      | "canMoveToInbox"
      | "canMoveToSpam"
      | "canMoveToTrash"
  ) =>
    props.mailboxActions[capability] &&
    actionThreads.every(
      ({ threadId }) =>
        (
          props.mailboxContextsByThreadId?.get(threadId)?.mailboxActions ??
          props.mailboxActions
        )[capability]
    );
  const runMatchingAction = (action: BulkMailAction) => {
    if (
      matchingScope === null ||
      matchingScope.unavailableReason !== null ||
      matchingScope.preparePending
    ) {
      return;
    }
    const submittedSelection = selection.selectionIdentity;
    matchingScope.submitPrepare(
      {
        action,
        autoStart: !bulkMailActionNeedsReview(action),
        folder: matchingScope.folder,
        query: props.searchQuery,
      },
      {
        onSuccess: () => {
          selection.clearSelectionIfUnchanged(submittedSelection);
        },
      }
    );
  };
  const [deletion, setDeletion] = useState<{
    scopeKey: string | null;
    threads: ThreadListEntry[];
  } | null>(null);
  const requestDeletion = (threads: ThreadListEntry[]) => {
    if (threads.length > 0) {
      setDeletion({
        scopeKey: selection.selectionIdentity.scopeKey,
        threads,
      });
    }
  };
  const deletionCount = deletion?.threads.length ?? 0;
  const deletesDrafts =
    deletion?.threads[0]?.anchorMessage.draftId !== undefined;
  const deletionTitle = deletesDrafts
    ? `Delete ${deletionCount === 1 ? "this draft" : `${deletionCount} drafts`}?`
    : `Delete ${deletionCount === 1 ? "this conversation" : `${deletionCount} conversations`} permanently?`;
  // Snooze reads the list ref only when the user selects the action.
  // oxlint-disable-next-line react/refs
  const loadedBulkActions = buildMessageListBulkActions({
    actionThreads,
    activeMailbox: actionMailbox,
    canDeletePermanently: canMove("canDeletePermanently"),
    canMarkRead,
    canMoveToInbox: canMove("canMoveToInbox"),
    canMoveToSpam: canMove("canMoveToSpam"),
    canMoveToTrash: canMove("canMoveToTrash"),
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
    keepOpenOnPlacement: mixedScope === "all",
    mailboxActions: props.mailboxActions,
    mailboxContextsByThreadId: props.mailboxContextsByThreadId,
    mailboxProvider: actionMailboxProvider,
    onDelete: requestDeletion,
    onSnooze: () => {
      if (!isBulkThreadActionPending) {
        openSnooze(actionThreads);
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
  let bulkActions = loadedBulkActions;
  if (allMatching) {
    bulkActions = buildMatchingBulkActions({
      canQuarantine: matchingScope.canQuarantine,
      folder: matchingScope.folder,
      mailboxActions: props.mailboxActions,
      mailboxProvider: matchingScope.mailboxProvider,
      onRun: runMatchingAction,
      pending: matchingScope.preparePending,
    });
  } else if (mixedDraftSelection) {
    bulkActions = [];
  }

  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const placementAction = bulkActions.find(
    (action) => action.shortcutId === "list-done"
  );
  // The list's scoped shortcut runs before the reading pane's document shortcut.
  useHotkey(
    characterShortcutsEnabled &&
      canUseListHotkeys &&
      (hasActiveMessage || canUseListActions)
      ? listPlacementShortcut?.keys[0]
      : undefined,
    (event) => {
      const hasSelection = selection.selectedThreadIds.size > 0;
      const hasFocusedRow =
        selection.keyboardFocusedThreadId !== null &&
        selection.keyboardFocusedThreadId === selection.focusedThread?.threadId;
      if (
        !hasSelection &&
        !hasFocusedRow &&
        hasActiveMessage &&
        threadedMessages.some((thread) => thread.threadId === activeThreadId)
      ) {
        return;
      }
      if (!claimAppShortcut(event) || event.repeat) {
        return;
      }
      if (!hasSelection && !hasFocusedRow) {
        toast.info("Select or open a conversation to mark it done.", {
          id: "mail-placement-target",
        });
        return;
      }
      if (
        canUseListActions &&
        placementAction?.disabled !== true &&
        (allMatching ||
          selection.selectedThreads.length === selection.selectedThreadIds.size)
      ) {
        void placementAction?.onSelect?.();
      }
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      ignoreInputs: true,
      ...(hasActiveMessage ? { target: listContainerRef } : {}),
    }
  );
  useHotkeys(
    omitDisabledHotkeys(
      // oxlint-disable-next-line react/refs
      buildMessageListHotkeys({
        actionHotkeysEnabled,
        activeMessageId: props.activeMessageId,
        bulkActions,
        canOpenBulkLabels,
        listNavigationHotkeysEnabled,
        navigation,
        onDeactivateActiveMessage: props.onDeactivateActiveMessage,
        openBulkLabels,
        openFocusedThread,
        selection,
        threadedMessages,
      })
    ).filter(
      ({ hotkey }) => characterShortcutsEnabled || !isCharacterShortcut(hotkey)
    ),
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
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
  const matchingLabels: MessageListMatchingLabels | null =
    allMatching &&
    labelMailboxId !== null &&
    props.activeMailbox !== "drafts" &&
    (matchingLabelsDisabledReason !== null ||
      labelCatalog === undefined ||
      userLabels.length > 0)
      ? {
          disabledReason: matchingLabelsDisabledReason ?? undefined,
          isPending: matchingScope.preparePending,
          labels: labelCatalog,
          mailboxId: labelMailboxId,
          onApply: ({ kind, labelId }) => {
            setIsBulkLabelsOpen(false);
            runMatchingAction({ kind, labelIds: [labelId] });
          },
          onOpenChange: setIsBulkLabelsOpen,
          open: isBulkLabelsOpen,
        }
      : null;

  let selectAllMatching: Parameters<
    typeof useMessageListCommands
  >[0]["selectAllMatching"] = null;
  if (matchingScope !== null) {
    if (allMatching) {
      selectAllMatching = {
        reason: "All matching messages are already selected.",
        state: "unavailable",
      };
    } else if (matchingScope.unavailableReason !== null) {
      selectAllMatching = {
        reason: matchingScope.unavailableReason,
        state: "unavailable",
      };
    } else if (threadedMessages.length === 0) {
      selectAllMatching = {
        reason: "No conversations are loaded.",
        state: "unavailable",
      };
    } else {
      selectAllMatching = {
        execute: selection.selectAllMatching,
        state: "available",
      };
    }
  }

  useMessageListCommands({
    actions: bulkActions,
    activeMailbox: actionMailbox,
    allMatching,
    areLabelsPending: areSelectedLabelsPending,
    canFocusSearch,
    canSelectFocusedThread: selection.canSelectFocusedThread,
    focusedSubject: selection.focusedThread?.subject ?? "",
    hasActiveMessage,
    hasFocusedThread: selection.focusedThread !== null,
    hasLabelTarget: labelMailboxId !== null && labelMailboxActions !== null,
    hasNextConversation: !!navigation.onNext,
    hasPreviousConversation: !!navigation.onPrevious,
    hasUserLabels: userLabels.length > 0,
    isPending: isBulkActionPending || isMatchingPreparePending,
    isSelecting,
    labelsDisabledReason:
      matchingLabelsDisabledReason ??
      (isMatchingPreparePending
        ? "Wait for the current action to finish."
        : null),
    loadedCount: selection.selectableThreadIds.size,
    onClearSelection: selection.clearSelection,
    onFocusSearch,
    onOpenBulkActivity,
    onOpenFocusedThread: openFocusedThread,
    onOpenLabels: openBulkLabels,
    onOpenNextConversation: () => {
      navigation.onNext?.();
    },
    onOpenPreviousConversation: () => {
      navigation.onPrevious?.();
    },
    onSelectAll: () => {
      selection.toggleAllLoadedThreads(true);
    },
    onToggleFocusedSelection: selection.toggleFocusedThreadSelection,
    scopeKey: JSON.stringify([
      allMatching,
      props.mailboxId,
      selection.selectionIdentity.scopeKey,
      props.activeMailbox,
      props.activeMessageId ?? null,
      props.searchQuery,
      selection.focusedThread?.threadId,
      actionThreads.map((thread) => thread.threadId).toSorted(),
    ]),
    selectAllMatching,
    selectedCount: selection.selectedThreads.length,
    supportsSelection: actionMailboxProvider !== "api",
  });
  const openThreadSnooze = useCallback(
    (thread: ThreadListEntry) => {
      snoozeRowIndexRef.current =
        listContainerRef.current?.querySelector<HTMLElement>(
          `li[data-thread-id="${CSS.escape(thread.threadId)}"]`
        )?.dataset.index ?? null;
      setSnoozeThreads([thread]);
    },
    [listContainerRef]
  );
  return {
    actionMailbox,
    allMatching,
    bulkActions,
    bulkLabels,
    deletionDialog: (
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && deletion) {
            setDeletion({ ...deletion, scopeKey: null });
          }
        }}
        onOpenChangeComplete={(open) => {
          if (!open) {
            setDeletion(null);
          }
        }}
        open={deletion?.scopeKey === selection.selectionIdentity.scopeKey}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deletionTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletesDrafts || deletion === null
                ? "This also deletes any attachments. You can’t undo this action."
                : `This deletes the messages and attachments in ${getMailConversationFolder(deletion.threads[0].anchorMessage) === "spam" ? "Spam" : "Trash"} for everyone. You can’t undo this action.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton>Cancel</AlertDialogCloseButton>
            <AlertDialogCloseButton
              onClick={() => {
                if (
                  deletion?.scopeKey === selection.selectionIdentity.scopeKey
                ) {
                  void (deletesDrafts
                    ? runActionThreads(
                        props.mailboxActions.deleteDrafts,
                        threadActionSuccessMessage.deleteDrafts,
                        { threads: deletion.threads }
                      )
                    : runActionThreads(
                        props.mailboxActions.deleteThreadsPermanently,
                        threadActionSuccessMessage.deletePermanently,
                        {
                          closeActiveIfIncluded: true,
                          threads: deletion.threads,
                        }
                      ));
                }
              }}
              variant="destructive"
            >
              {deletesDrafts
                ? `Delete ${deletionCount === 1 ? "draft" : "drafts"}`
                : "Delete permanently"}
            </AlertDialogCloseButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
    handleClearSelection: selection.clearSelection,
    handleScrollListToTop: selection.scrollListToTop,
    handleToggleAllLoadedThreads: selection.toggleAllLoadedThreads,
    isBulkActionPending:
      isBulkActionPending || matchingScope?.preparePending === true,
    matchingLabels,
    mixedDraftSelection,
    openThreadSnooze,
    requestDeletion,
    snoozeDialog: (
      <MailSnoozePopover
        anchor={() =>
          findSnoozeRow(snoozeThreads) ??
          listContainerRef.current?.querySelector("[data-selection-tray]") ??
          null
        }
        finalFocus={() => {
          const index = snoozeRowIndexRef.current;
          snoozeRowIndexRef.current = null;
          // A snoozed row leaves the list, so the row that takes its place gets focus.
          const row =
            findSnoozeRow(snoozeThreads) ??
            (index === null
              ? null
              : (listContainerRef.current?.querySelector(
                  `li[data-index="${index}"]`
                ) ??
                listContainerRef.current?.querySelector(
                  `li[data-index="${Number(index) - 1}"]`
                )));
          return (
            row?.querySelector<HTMLElement>("[data-message-row-trigger]") ??
            null
          );
        }}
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
  const { isPending: scheduledSentPending, queries: scheduledSentQueries } =
    useScheduledSentRows(props.scheduledSentSources);
  const hasScheduledSent = (props.scheduledSentSources?.length ?? 0) > 0;
  const isPending = props.isPending || scheduledSentPending;
  const hideSentRows = hasScheduledSent && isPending;
  const flattenedMessages = useMemo(
    () => (hideSentRows ? [] : props.messages.flatMap((page) => page.messages)),
    [props.messages, hideSentRows]
  );
  const hasMailboxContexts = props.mailboxContextsByThreadId !== undefined;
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
  const committedQuery = props.searchQuery.trim();
  const { mixedScope, scope, searchFolder } = useMailListScope(
    props.activeMailbox,
    committedQuery,
    props.mailboxProvider
  );
  const listScope = `${props.mailboxId}:${scope}`;
  const committedScope = `${listScope}:${committedQuery}`;
  const selectionScopeKey = props.selectionScopeKey ?? committedScope;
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
  const setMailboxSearch = useMailboxSearchActions();
  const router = useRouter();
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
  const threadedMessages = useMemo(() => {
    if (activeRelatedSearch !== null) {
      return [];
    }
    return props.activeMailbox === "drafts"
      ? flattenedMessages.map((message) =>
          buildDraftListEntry(message, hasMailboxContexts)
        )
      : buildThreadListEntries(flattenedMessages);
  }, [
    activeRelatedSearch,
    flattenedMessages,
    hasMailboxContexts,
    props.activeMailbox,
  ]);
  const countKnown =
    !isPending &&
    !props.isError &&
    props.hasPendingSources !== true &&
    !props.hasNextPage &&
    props.incompleteSources !== true &&
    activeRelatedSearch === null;
  const showAllInboxes = hasMailboxContexts && props.activeMailbox === "inbox";
  const selection = useMessageListSelection({
    activeMailbox: props.activeMailbox,
    activeThreadId,
    isPending,
    mailboxContextsByThreadId: props.mailboxContextsByThreadId,
    mailboxId: props.mailboxId,
    mailboxProvider: props.mailboxProvider,
    onActivateMessage: props.onActivateMessage,
    onDeactivateActiveMessage: props.onDeactivateActiveMessage,
    searchQuery: props.searchQuery,
    selectionScopeKey,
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
  const inboxLayoutRef = useRef<InboxRowLayout | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const localSearchRef = useRef<(() => void) | null>(null);
  const focusSearchRef = props.searchHandle ?? localSearchRef;
  const isListVisible = useElementVisible(listContainerRef);
  const related = useSemanticSearch({
    active: activeRelatedSearch !== null && isListVisible,
    kind: "mail",
    mailboxId: props.mailboxId,
    poll: false,
    submitted: activeRelatedSearch?.query ? activeRelatedSearch : null,
  });
  const { navigation, openFocusedThread, openRelated } = useReaderNavigation({
    activeThreadId,
    countKnown,
    props,
    related: activeRelatedSearch ? related : null,
    selection,
    threadedMessages,
  });
  const isSelecting =
    selection.selectedThreadIds.size > 0 && actionMailboxProvider !== "api";
  const bulkJobsProvider =
    mailFeatures.backgroundActions &&
    props.mailboxContextsByThreadId === undefined &&
    props.searchMailboxes === undefined &&
    props.mailboxProvider !== "api" &&
    props.mailboxId.trim() !== "" &&
    !isSandboxMailboxId(props.mailboxId)
      ? props.mailboxProvider
      : null;
  const mailboxesQuery = useQuery(
    mailboxesQueryOptions(bulkJobsProvider !== null)
  );
  const currentMailbox =
    bulkJobsProvider === null
      ? undefined
      : mailboxesQuery.data?.groups
          .flatMap((group) => group.mailboxes)
          .find((mailbox) => mailbox.id === props.mailboxId);
  let mailboxLabel: string | null = null;
  if (currentMailbox !== undefined) {
    const trimmedName = currentMailbox.displayName?.trim() ?? "";
    mailboxLabel =
      trimmedName === ""
        ? currentMailbox.emailAddress
        : `${trimmedName}, ${currentMailbox.emailAddress}`;
  }
  const bulkJobs = useBulkMailJobs({
    enabled: bulkJobsProvider !== null,
    focusedJobId: props.focusedBulkJobId,
    mailboxId: props.mailboxId,
  });
  const { activityJobs, activityOpen, setActivityOpen } = useBulkMailActivity({
    focusedJobId: props.focusedBulkJobId,
    jobs: bulkJobs.jobs,
    mailboxId: bulkJobsProvider === null ? null : props.mailboxId,
  });
  const bulkFolder = getBulkMailFolder(props.activeMailbox);
  let matchingUnavailableReason: string | null = null;
  if (bulkJobsProvider !== null) {
    if (currentMailbox?.connectionStatus === "needs_reconnect") {
      matchingUnavailableReason =
        "Reconnect this mailbox to select all matching messages.";
    } else {
      matchingUnavailableReason = getMailSearchIssue(
        props.searchQuery,
        [bulkJobsProvider],
        undefined,
        { strict: true }
      );
    }
  }
  const matchingScope =
    bulkJobsProvider !== null &&
    bulkFolder !== null &&
    mixedScope === undefined &&
    activeRelatedSearch === null
      ? {
          canManageLabels:
            bulkJobsProvider === "gmail" ||
            currentMailbox?.capabilities.canManageLabels === true,
          canQuarantine:
            bulkJobsProvider === "gmail" ||
            currentMailbox?.grantRole === "manager",
          folder: bulkFolder,
          mailboxProvider: bulkJobsProvider,
          preparePending: bulkJobs.preparePending,
          submitPrepare: bulkJobs.submitPrepare,
          unavailableReason: matchingUnavailableReason,
        }
      : null;
  const {
    actionMailbox,
    allMatching,
    bulkActions,
    bulkLabels,
    deletionDialog,
    handleClearSelection,
    handleScrollListToTop,
    handleToggleAllLoadedThreads,
    isBulkActionPending,
    matchingLabels,
    mixedDraftSelection,
    openThreadSnooze,
    requestDeletion,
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
    listContainerRef,
    matchingScope,
    mixedScope,
    navigation,
    onFocusSearch: () => {
      focusSearchRef.current?.();
    },
    onOpenBulkActivity:
      bulkJobsProvider !== null && bulkJobs.jobs.length > 0
        ? () => {
            setActivityOpen(true);
          }
        : undefined,
    onViewBulkJob: async (job) => {
      const { pathname, search } = router.state.location;
      const current = mailboxSearchSchema.safeParse(search);
      const inJobMailbox =
        pathname === "/" &&
        current.success &&
        current.data.mailboxId === job.mailboxId &&
        current.data.mailbox !== "compose" &&
        current.data.mailbox !== "snippets" &&
        current.data.view === "inbox" &&
        current.data.workspace === undefined;
      try {
        await setMailboxSearch(
          inJobMailbox
            ? { bulkJobId: job.id }
            : {
                bulkJobId: job.id,
                mailbox: "inbox",
                mailboxId: job.mailboxId,
                messageId: null,
                query: null,
                threadId: null,
                view: "inbox",
                workspace: null,
              },
          { replace: inJobMailbox }
        );
      } catch (error) {
        toastError(error, { boundary: "bulk-mail-job-link" });
      }
    },
    openFocusedThread,
    props,
    selection,
    suspendListHotkeys: activeRelatedSearch !== null,
    threadedMessages,
    userLabels,
  });

  const findRelated = (query: string) => {
    handleClearSelection();
    setRelatedSearch((previous) => ({
      pendingFrom:
        query === "" || query === committedQuery ? null : committedScope,
      query,
      request: (previous?.request ?? 0) + 1,
      scope: query === "" ? committedScope : `${listScope}:${query}`,
    }));
  };
  const committedRelatedQuery =
    canFindRelated &&
    props.hasPendingSources !== true &&
    !props.isRefreshing &&
    isPlainTextMailSearch(committedQuery)
      ? committedQuery
      : "";
  let selectedItemLabel =
    actionMailbox === "drafts" ? "drafts" : "conversations";
  if (mixedDraftSelection) {
    selectedItemLabel = "items";
  }

  const quickFilterCounts =
    countKnown &&
    props.activeMailbox === "inbox" &&
    props.wideCompactRows === true &&
    !props.searchQuery.trim()
      ? getInboxQuickFilterCounts(
          threadedMessages,
          mixedScope === "inbox-and-sent"
        )
      : undefined;
  const list = (
    <div
      className="@container relative flex min-h-0 flex-1 flex-col"
      ref={listContainerRef}
    >
      {deletionDialog}
      {snoozeDialog}
      <MessageListHeader
        onOpenSidebar={props.onOpenSidebar}
        search={
          <MessageListSearch
            activeMailbox={props.activeMailbox}
            wide={props.wideCompactRows}
            resultCount={countKnown ? threadedMessages.length : undefined}
            unreadCount={quickFilterCounts?.unreadCount}
            attachmentCount={quickFilterCounts?.attachmentCount}
            heading={
              <>
                <Text as="span" truncate weight="medium">
                  {showAllInboxes
                    ? "All inboxes"
                    : props.activeMailbox.charAt(0).toUpperCase() +
                      props.activeMailbox.slice(1)}
                </Text>
                {countKnown && (
                  <Text as="span" size="caption" tone="muted">
                    {threadedMessages.length}
                  </Text>
                )}
              </>
            }
            activeMessageId={props.activeMessageId}
            canSearchImportant={
              props.canSearchImportant ??
              currentMailbox?.importantMailEnabled !== false
            }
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
            onSearchScopeChange={(folder, query) => {
              setRelatedSearch(null);
              void (async () => {
                try {
                  await setMailboxSearch(
                    {
                      messageId: null,
                      query,
                      searchFolder: folder ?? null,
                      threadId: null,
                    },
                    { replace: false }
                  );
                } catch (error) {
                  toastError(error, {
                    boundary: "search-scope",
                    fallback: "Could not change the search folder.",
                  });
                }
              })();
            }}
            searchQuery={props.searchQuery}
            searchFolder={
              props.mailboxProvider === "api" ? "sent" : searchFolder
            }
            searchMailboxes={props.searchMailboxes}
            toolbarActions={
              bulkJobsProvider === null ? null : (
                <BulkMailActivityButton
                  jobs={activityJobs}
                  labelNames={bulkJobs.labelNames}
                  onOpen={() => {
                    setActivityOpen(true);
                  }}
                />
              )
            }
          />
        }
      />

      {props.headerAddon !== undefined && props.headerAddon !== null && (
        <div className="px-2 pb-2 empty:hidden @sm:px-4">
          {props.headerAddon}
        </div>
      )}
      {bulkJobsProvider !== null && (
        <div className="space-y-2 px-2 pb-2 empty:hidden @sm:px-4">
          <BulkMailActivity
            activityOpen={activityOpen}
            control={bulkJobs.control}
            focusedJobId={props.focusedBulkJobId}
            focusedJobStatus={bulkJobs.focusedJobStatus}
            isRetryingFocusedJob={bulkJobs.isRetryingFocusedJob}
            jobs={activityJobs}
            labelNames={bulkJobs.labelNames}
            mailboxLabel={mailboxLabel}
            onActivityOpenChange={setActivityOpen}
            onClearFocusedJob={props.onClearFocusedBulkJob}
            onRetryFocusedJob={bulkJobs.handleRetryFocusedJob}
            pendingControl={bulkJobs.pendingControl}
            reviewJobId={bulkJobs.reviewJobId}
            setReviewJobId={bulkJobs.setReviewJobId}
          />
        </div>
      )}
      {props.listNotices !== undefined && props.listNotices !== null && (
        <div className="px-2 pb-2 empty:hidden @sm:px-4">
          {props.listNotices}
        </div>
      )}
      {(props.activeMailbox === "trash" || props.activeMailbox === "spam") &&
        props.mailboxProvider !== "api" && (
          <p className="px-6 pb-2 text-caption text-muted-fg">
            {`Deleted permanently after ${DISCARDED_MAIL_DAYS} days.`}
          </p>
        )}

      {activeRelatedSearch === null ? (
        <div className="flex min-h-0 flex-1 flex-col" key={selectionScopeKey}>
          <MessageListScrollPane
            inboxLayoutRef={hasMailboxContexts ? inboxLayoutRef : undefined}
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
            mixedScope={mixedScope}
            leadingRows={
              !isPending && props.scheduledSentSources ? (
                <ScheduledSentRows
                  queries={scheduledSentQueries}
                  searchQuery={props.searchQuery}
                  sources={props.scheduledSentSources}
                />
              ) : null
            }
            list={props}
            onKeyboardOpenMessage={props.onKeyboardOpenMessage}
            onDelete={requestDeletion}
            onThreadSnooze={openThreadSnooze}
            selection={selection}
            showSelectionTray={isSelecting}
            threadedMessages={threadedMessages}
          />
        </div>
      ) : (
        <RelatedEmails
          state={related}
          activeThreadId={rowActiveThreadId}
          key={activeRelatedSearch.scope}
          onClose={() => {
            setRelatedSearch(null);
          }}
          onOpen={(messageId, threadId) => {
            void openRelated(messageId, threadId);
          }}
          onRetry={() => {
            setRelatedSearch((previous) =>
              previous === null
                ? null
                : { ...previous, request: previous.request + 1 }
            );
          }}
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
            itemLabelPlural={selectedItemLabel}
            labels={bulkLabels}
            loadedCount={selection.selectableThreadIds.size}
            matchingLabels={matchingLabels}
            onClearSelection={handleClearSelection}
            onToggleAll={handleToggleAllLoadedThreads}
            pending={isBulkActionPending}
            unavailableReason={
              mixedDraftSelection
                ? "Select drafts or conversations to see available actions."
                : undefined
            }
            scope={
              matchingScope === null
                ? null
                : {
                    allMatching,
                    disabled: matchingScope.preparePending,
                    loadedCount: threadedMessages.length,
                    ...describeMatchingScope(
                      matchingScope.folder,
                      props.searchQuery
                    ),
                    onSelectMatching: selection.selectAllMatching,
                    onSelectPicked: selection.selectPickedThreads,
                    // Outside the matching scope the tray counts what the rows show.
                    pickedCount: allMatching
                      ? selection.pickedCount
                      : selection.selectedThreadIds.size,
                    unavailableReason: matchingScope.unavailableReason,
                  }
            }
            selectedCount={selection.selectedThreadIds.size}
          />
        ) : null}
      </MessageListSelectionTray>
    </div>
  );
  const reading = props.activeMailbox !== "drafts" && !!props.activeMessageId;
  return (
    <>
      <WorkspaceSection
        className={cn({
          flex: !reading,
          hidden: reading,
          "lg:hidden": props.wideCompactRows === true && reading,
        })}
        layout="cell"
      >
        {list}
      </WorkspaceSection>
      {props.renderDetail(navigation)}
    </>
  );
};

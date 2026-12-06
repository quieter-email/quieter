"use client";

import {
  ArrowLeft01Icon,
  ArrowRightDoubleIcon,
  Delete01Icon,
  Delete02Icon,
  Mail01Icon,
  MailOpen02Icon,
  MailReply02Icon,
  MailReplyAll02Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import {
  buildComposeDraftFromMessageAction,
  findLinkedDraftForMessage,
  hasDistinctReplyAllRecipients,
} from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { toastMailActionResult } from "@quieter/app/features/mailbox/components/mail-action-undo";
import type { MailUndoTicket } from "@quieter/app/features/mailbox/components/mail-action-undo";
import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import type { MailConversationFolder } from "@quieter/mail/messages";
import { useHotkeys } from "@tanstack/react-hotkeys";

import { useRegisterCommands } from "../../hotkeys/components/command-palette-context";
import type { AppCommand } from "../../hotkeys/domain/app-commands";
import {
  isCharacterShortcut,
  KEYBOARD_SHORTCUTS,
} from "../../hotkeys/domain/keyboard-shortcuts";
import type { KeyboardShortcutId } from "../../hotkeys/domain/keyboard-shortcuts";

const runThreadAction = async (
  action: (undo: MailUndoTicket[]) => Promise<void>,
  successMessage: string
) => {
  const undo: MailUndoTicket[] = [];
  try {
    await action(undo);
    toastMailActionResult(successMessage, undo);
  } catch (error) {
    toastError(error, {
      boundary: "message-actions",
      fallback: "Could not update message.",
    });
    if (undo.length > 0) {
      toastMailActionResult("Some changes were applied.", undo);
    }
  }
};

export const useMessageViewHotkeys = ({
  activeMailbox,
  canComposeFromMailbox,
  conversationFolder,
  currentUserEmail,
  forwardDraftMessage,
  hotkeyMessage,
  importanceIcon,
  importanceLabel,
  isActionPending,
  isInSpam,
  isInTrash,
  mailboxActions,
  mailboxId,
  onBackToList,
  onComposeDraftRequested,
  onToggleImportance,
  onTogglePlacement,
  placementIcon,
  placementLabel,
  senderDomain,
  threadMessages,
}: {
  activeMailbox: MailboxCategory;
  canComposeFromMailbox: boolean;
  conversationFolder?: MailConversationFolder;
  currentUserEmail?: string | null;
  forwardDraftMessage: MessageListItem | null;
  hotkeyMessage: MessageListItem;
  importanceIcon?: IconSvgElement;
  importanceLabel?: string;
  isActionPending: boolean;
  isInSpam: boolean;
  isInTrash: boolean;
  mailboxActions: MailboxActions;
  mailboxId: string;
  onBackToList?: () => void;
  onComposeDraftRequested?: (draft: ComposeDraftState) => void;
  onToggleImportance?: () => void;
  onTogglePlacement?: () => void;
  placementIcon?: IconSvgElement;
  placementLabel?: string;
  senderDomain: string | null;
  threadMessages: readonly MessageListItem[];
}) => {
  const requestComposeAction = (action: "reply" | "reply-all" | "forward") => {
    if (!canComposeFromMailbox || onComposeDraftRequested === undefined) {
      return;
    }
    onComposeDraftRequested(
      buildComposeDraftFromMessageAction({
        action,
        currentUserEmail,
        existingDraftMessage:
          action === "forward"
            ? forwardDraftMessage
            : findLinkedDraftForMessage(threadMessages, hotkeyMessage, action),
        message: hotkeyMessage,
        senderDomain,
      })
    );
  };
  const normalizedSubject = hotkeyMessage.subject?.trim() || "(No subject)";
  const canCompose =
    canComposeFromMailbox &&
    onComposeDraftRequested !== undefined &&
    activeMailbox !== "drafts";
  const composeUnavailableReason =
    activeMailbox === "drafts"
      ? "Open the draft instead of replying or forwarding."
      : "Choose a connected mailbox you can send from.";
  const canMarkRead = mailboxActions.canMarkRead && activeMailbox !== "drafts";
  const unavailableActionReason =
    "This action is unavailable for this conversation.";
  const threadPendingReason = isActionPending
    ? "Wait for the current action to finish."
    : unavailableActionReason;
  const actions: {
    enabled: boolean;
    execute: () => void | Promise<void>;
    icon?: IconSvgElement;
    keywords?: string;
    label?: string;
    reason: string;
    shortcutId: KeyboardShortcutId;
    tone?: "destructive";
  }[] = [
    {
      enabled: canCompose,
      execute: () => {
        requestComposeAction("reply");
      },
      icon: MailReply02Icon,
      reason: composeUnavailableReason,
      shortcutId: "detail-reply",
    },
    {
      enabled:
        canCompose &&
        hasDistinctReplyAllRecipients(
          hotkeyMessage,
          currentUserEmail,
          senderDomain
        ),
      execute: () => {
        requestComposeAction("reply-all");
      },
      icon: MailReplyAll02Icon,
      reason: canCompose
        ? "There are no additional recipients to reply to."
        : composeUnavailableReason,
      shortcutId: "detail-reply-all",
    },
    {
      enabled: canCompose,
      execute: () => {
        requestComposeAction("forward");
      },
      icon: ArrowRightDoubleIcon,
      reason: composeUnavailableReason,
      shortcutId: "detail-forward",
    },
    {
      enabled: !isActionPending && onTogglePlacement !== undefined,
      execute: () => {
        onTogglePlacement?.();
      },
      icon: placementIcon,
      keywords: "done archive inbox",
      label: placementLabel,
      reason: threadPendingReason,
      shortcutId: "detail-done",
    },
    {
      enabled: !isActionPending && onToggleImportance !== undefined,
      execute: () => {
        onToggleImportance?.();
      },
      icon: importanceIcon,
      keywords: "important star flag",
      label: importanceLabel,
      reason: threadPendingReason,
      shortcutId: "detail-important",
    },
    {
      enabled:
        !isActionPending &&
        mailboxActions.canMoveToTrash &&
        activeMailbox !== "drafts" &&
        !isInTrash,
      execute: async () => {
        await runThreadAction(async (undo) => {
          const pending = mailboxActions.moveThreadToTrash(
            hotkeyMessage.threadId,
            conversationFolder,
            undo
          );
          onBackToList?.();
          await pending;
        }, "Conversation moved to Trash.");
      },
      icon: Delete01Icon,
      reason: unavailableActionReason,
      shortcutId: "detail-trash",
      tone: "destructive",
    },
    {
      enabled:
        !isActionPending &&
        mailboxActions.canMoveToSpam &&
        (activeMailbox === "inbox" || activeMailbox === "important") &&
        !isInSpam &&
        !isInTrash,
      execute: async () => {
        await runThreadAction(async (undo) => {
          const pending = mailboxActions.markThreadAsSpam(
            hotkeyMessage.threadId,
            undo
          );
          onBackToList?.();
          await pending;
        }, "Conversation marked as Spam.");
      },
      icon: Delete02Icon,
      reason: unavailableActionReason,
      shortcutId: "detail-spam",
      tone: "destructive",
    },
    {
      enabled: canMarkRead,
      execute: async () => {
        await runThreadAction(async () => {
          await mailboxActions.markThreadAsRead(
            hotkeyMessage.threadId,
            conversationFolder
          );
        }, "Conversation marked as Read.");
      },
      icon: MailOpen02Icon,
      reason: unavailableActionReason,
      shortcutId: "detail-mark-read",
    },
    {
      enabled: canMarkRead,
      execute: async () => {
        await runThreadAction(async () => {
          await mailboxActions.markThreadAsUnread(
            hotkeyMessage.threadId,
            conversationFolder
          );
        }, "Conversation marked as Unread.");
      },
      icon: Mail01Icon,
      reason: unavailableActionReason,
      shortcutId: "detail-mark-unread",
    },
  ];
  const commands: AppCommand[] = KEYBOARD_SHORTCUTS.flatMap((shortcut) => {
    const action = actions.find((item) => item.shortcutId === shortcut.id);
    if (action === undefined) {
      return [];
    }
    return [
      {
        group: "Conversation actions",
        icon: action.icon,
        id: shortcut.id,
        keywords: action.keywords,
        label: action.label ?? shortcut.label,
        shortcutId: shortcut.id,
        tone: action.tone,
        ...(action.enabled
          ? { execute: action.execute, state: "available" }
          : { reason: action.reason, state: "unavailable" }),
      },
    ];
  });
  commands.push({
    group: "Navigation",
    icon: ArrowLeft01Icon,
    id: "detail-back",
    label: "Back to list",
    shortcutId: "detail-back",
    ...(onBackToList === undefined
      ? {
          reason: "Open the conversation from a mail list first.",
          state: "unavailable",
        }
      : { execute: onBackToList, state: "available" }),
  });
  useRegisterCommands(
    commands,
    JSON.stringify([
      mailboxId,
      activeMailbox,
      hotkeyMessage.threadId,
      hotkeyMessage.id,
    ]),
    normalizedSubject
  );
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  useHotkeys(
    KEYBOARD_SHORTCUTS.flatMap((shortcut) => {
      const action = actions.find((item) => item.shortcutId === shortcut.id);
      if (action?.enabled !== true || !("keys" in shortcut)) {
        return [];
      }
      return shortcut.keys
        .filter(
          (hotkey) => characterShortcutsEnabled || !isCharacterShortcut(hotkey)
        )
        .map((hotkey) => ({
          callback: (event: KeyboardEvent) => {
            if (
              (shortcut.id !== "detail-done" || !event.repeat) &&
              claimAppShortcut(event)
            ) {
              void action.execute();
            }
          },
          hotkey,
        }));
    }),
    { ...APP_SHORTCUT_EVENT_OPTIONS, ignoreInputs: true }
  );
};

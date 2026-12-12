import { beginMailActionFeedback } from "@quieter/app/features/mailbox/components/mail-action-undo";
import type {
  MailActionKind,
  MailUndoTicket,
} from "@quieter/app/features/mailbox/components/mail-action-undo";
import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import type { MailConversationFolder } from "@quieter/mail/messages";
import type { MailSnoozeCommand } from "@quieter/mail/snooze";

export type LabelChanges = {
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

export type ThreadActionHandlers = {
  onApplySnooze?: (
    threadId: string,
    command: MailSnoozeCommand
  ) => void | Promise<void>;
  restoreTrashLabel?: string;
  placementScope?: MailboxActions["placementScope"];
  onMarkDone?: (threadId: string) => void | Promise<void>;
  onReturnToInbox?: (threadId: string) => void | Promise<void>;
  onSetImportance?: (
    threadId: string,
    important: boolean
  ) => void | Promise<void>;
  onDeleteDraft?: (message: MessageListItem) => void | Promise<void>;
  onMarkAsRead?: (threadId: string) => void | Promise<void>;
  onMarkAsSpam?: (threadId: string) => void | Promise<void>;
  onMarkAsUnread?: (threadId: string) => void | Promise<void>;
  onOpenDraft?: (message: MessageListItem) => void | Promise<void>;
  onUnsubscribe?: (messageId: string) => Promise<boolean>;
  onUpdateLabels?: (
    threadId: string,
    changes: LabelChanges
  ) => void | Promise<void>;
  onMoveToTrash?: (threadId: string) => void | Promise<void>;
  onUntrash?: (threadId: string) => void | Promise<void>;
  onUnmarkAsSpam?: (threadId: string) => void | Promise<void>;
};

type QueuePlacement = {
  prepare: () => Promise<boolean>;
  onUndone: () => void;
};

const runPlacementAction = async (
  action: (
    undo: MailUndoTicket[]
  ) => Promise<void> | Promise<(() => Promise<void>) | undefined>,
  kind: MailActionKind,
  close?: () => void,
  boundary = "message-actions",
  queue?: QueuePlacement
) => {
  if (queue && !(await queue.prepare())) {
    return;
  }
  const finish = beginMailActionFeedback({ count: 1, kind });
  const undo: MailUndoTicket[] = [];
  try {
    const pending = action(undo);
    if (!queue) {
      close?.();
    }
    const restore = await pending;
    if (queue) {
      close?.();
    }
    finish?.({
      applied: 1,
      onUndone: queue?.onUndone,
      restore: restore ?? undefined,
      undo,
    });
  } catch (error) {
    if (finish === null) {
      toastError(error, { boundary });
    } else {
      finish({ error: { boundary, cause: error }, undo });
    }
  }
};

export const createMailboxThreadMessageActionHandlers = ({
  activeMailbox,
  conversationFolder,
  keepOpenOnPlacement = false,
  mailboxActions,
  onBackToList,
  onCloseExcluded,
  queuePlacement,
  onOpenDraft,
  showDoneFeedback = false,
  supportsFolders = true,
  supportsLabels = true,
  restoreTrashLabel,
  supportsReadState = true,
  supportsUnsubscribe = true,
}: {
  activeMailbox?: MailboxCategory;
  conversationFolder?: MailConversationFolder;
  keepOpenOnPlacement?: boolean;
  mailboxActions: MailboxActions;
  onBackToList?: () => void;
  onCloseExcluded?: () => void;
  queuePlacement?: QueuePlacement;
  onOpenDraft?: (message: MessageListItem) => void | Promise<void>;
  showDoneFeedback?: boolean;
  supportsFolders?: boolean;
  supportsLabels?: boolean;
  restoreTrashLabel?: string;
  supportsReadState?: boolean;
  supportsUnsubscribe?: boolean;
}): ThreadActionHandlers => {
  const closeExcluded = onCloseExcluded ?? onBackToList;

  return {
    placementScope: mailboxActions.placementScope,
    restoreTrashLabel,
    ...(mailboxActions.canSetPlacement
      ? {
          onApplySnooze: async (
            threadId: string,
            command: MailSnoozeCommand
          ) => {
            try {
              await mailboxActions.applyThreadSnooze(threadId, command);
              if (
                !keepOpenOnPlacement &&
                (command.kind === "return-now" || command.kind === "cancel")
              ) {
                onBackToList?.();
              }
            } catch (error) {
              toastError(error, { boundary: "mail-snooze" });
            }
          },
          onMarkDone: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                const restore = await mailboxActions.markThreadDone(
                  threadId,
                  undo
                );
                return (showDoneFeedback || queuePlacement) && undo.length === 0
                  ? restore
                  : undefined;
              },
              "done",
              keepOpenOnPlacement
                ? undefined
                : (onBackToList ??
                    (activeMailbox === "inbox" ? onCloseExcluded : undefined)),
              "mail-placement",
              queuePlacement
            );
          },
          onReturnToInbox: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                await mailboxActions.returnThreadToInbox(threadId, undo);
              },
              "inbox",
              keepOpenOnPlacement
                ? undefined
                : (onBackToList ??
                    (activeMailbox === "done" ? onCloseExcluded : undefined)),
              "mail-placement",
              queuePlacement
            );
          },
        }
      : {}),
    ...(mailboxActions.canSetImportance
      ? {
          onSetImportance: async (threadId: string, important: boolean) => {
            try {
              await mailboxActions.setThreadImportance(threadId, important);
            } catch (error) {
              toastError(error, { boundary: "message-importance" });
            }
          },
        }
      : {}),
    ...(supportsReadState && mailboxActions.canMarkRead
      ? {
          onMarkAsRead: async (threadId: string) => {
            await mailboxActions.markThreadAsRead(threadId, conversationFolder);
          },
          onMarkAsUnread: async (threadId: string) => {
            await mailboxActions.markThreadAsUnread(
              threadId,
              conversationFolder
            );
          },
        }
      : {}),
    ...(supportsUnsubscribe
      ? { onUnsubscribe: mailboxActions.unsubscribeFromMessage }
      : {}),
    ...(supportsFolders
      ? {
          onDeleteDraft: async (message: MessageListItem) => {
            try {
              await mailboxActions.deleteDraft(message);
            } catch (error) {
              toastError(error, { boundary: "message-actions" });
            }
          },
          onOpenDraft,
        }
      : {}),
    ...(mailboxActions.canMoveToSpam
      ? {
          onMarkAsSpam: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                await mailboxActions.markThreadAsSpam(threadId, undo);
              },
              "mark-spam",
              activeMailbox === "spam" ? undefined : closeExcluded,
              "message-actions",
              queuePlacement
            );
          },
        }
      : {}),
    ...(mailboxActions.canMoveToTrash
      ? {
          onMoveToTrash: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                await mailboxActions.moveThreadToTrash(
                  threadId,
                  conversationFolder,
                  undo
                );
              },
              "trash",
              activeMailbox === "trash" ? undefined : closeExcluded,
              "message-actions",
              queuePlacement
            );
          },
        }
      : {}),
    ...(mailboxActions.canMoveToInbox
      ? {
          onUnmarkAsSpam: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                await mailboxActions.unmarkThreadAsSpam(threadId, undo);
              },
              "unmark-spam",
              activeMailbox === undefined || activeMailbox === "spam"
                ? closeExcluded
                : undefined
            );
          },
          onUntrash: async (threadId: string) => {
            await runPlacementAction(
              async (undo) => {
                await mailboxActions.untrashThread(threadId, undo);
              },
              "restore-trash",
              activeMailbox === undefined || activeMailbox === "trash"
                ? closeExcluded
                : undefined
            );
          },
        }
      : {}),
    ...(supportsLabels
      ? {
          onUpdateLabels: async (threadId: string, changes: LabelChanges) => {
            await mailboxActions.updateThreadLabels(threadId, changes);
          },
        }
      : {}),
  };
};

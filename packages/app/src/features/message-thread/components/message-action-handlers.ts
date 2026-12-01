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

export const createMailboxThreadMessageActionHandlers = ({
  activeMailbox,
  conversationFolder,
  mailboxActions,
  onBackToList,
  onCloseExcluded,
  onOpenDraft,
  supportsFolders = true,
  supportsLabels = true,
  restoreTrashLabel,
  supportsReadState = true,
  supportsUnsubscribe = true,
}: {
  activeMailbox?: MailboxCategory;
  conversationFolder?: MailConversationFolder;
  mailboxActions: MailboxActions;
  onBackToList?: () => void;
  onCloseExcluded?: () => void;
  onOpenDraft?: (message: MessageListItem) => void | Promise<void>;
  supportsFolders?: boolean;
  supportsLabels?: boolean;
  restoreTrashLabel?: string;
  supportsReadState?: boolean;
  supportsUnsubscribe?: boolean;
}): ThreadActionHandlers => {
  const closeExcluded = onCloseExcluded ?? onBackToList;
  const runFolderMove = async (
    action: () => void | Promise<void>,
    shouldClose: boolean
  ) => {
    try {
      await action();
      if (shouldClose) {
        closeExcluded?.();
      }
    } catch (error) {
      toastError(error, { boundary: "message-actions" });
    }
  };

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
              if (command.kind === "return-now" || command.kind === "cancel") {
                onBackToList?.();
              }
            } catch (error) {
              toastError(error, { boundary: "mail-snooze" });
            }
          },
          onMarkDone: async (threadId: string) => {
            try {
              await mailboxActions.markThreadDone(threadId);
              onBackToList?.();
            } catch (error) {
              toastError(error, { boundary: "mail-placement" });
            }
          },
          onReturnToInbox: async (threadId: string) => {
            try {
              await mailboxActions.returnThreadToInbox(threadId);
              onBackToList?.();
            } catch (error) {
              toastError(error, { boundary: "mail-placement" });
            }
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
            await runFolderMove(async () => {
              await mailboxActions.markThreadAsSpam(threadId);
            }, activeMailbox !== "spam");
          },
        }
      : {}),
    ...(mailboxActions.canMoveToTrash
      ? {
          onMoveToTrash: async (threadId: string) => {
            await runFolderMove(async () => {
              await mailboxActions.moveThreadToTrash(
                threadId,
                conversationFolder
              );
            }, activeMailbox !== "trash");
          },
        }
      : {}),
    ...(mailboxActions.canMoveToInbox
      ? {
          onUnmarkAsSpam: async (threadId: string) => {
            await runFolderMove(
              async () => {
                await mailboxActions.unmarkThreadAsSpam(threadId);
              },
              activeMailbox === undefined || activeMailbox === "spam"
            );
          },
          onUntrash: async (threadId: string) => {
            await runFolderMove(
              async () => {
                await mailboxActions.untrashThread(threadId);
              },
              activeMailbox === undefined || activeMailbox === "trash"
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

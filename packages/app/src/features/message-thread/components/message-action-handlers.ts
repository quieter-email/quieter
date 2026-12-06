import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import type { MailConversationFolder } from "@quieter/mail/messages";
import type { MailSnoozeCommand } from "@quieter/mail/snooze";
import { toast } from "@quieter/ui/toast";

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

const runPlacementAction = async (
  action: () => void | Promise<void>,
  close?: () => void,
  boundary = "message-actions"
) => {
  try {
    const pending = action();
    close?.();
    await pending;
  } catch (error) {
    toastError(error, { boundary });
  }
};

export const createMailboxThreadMessageActionHandlers = ({
  activeMailbox,
  conversationFolder,
  mailboxActions,
  onBackToList,
  onCloseExcluded,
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
  mailboxActions: MailboxActions;
  onBackToList?: () => void;
  onCloseExcluded?: () => void;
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
              if (command.kind === "return-now" || command.kind === "cancel") {
                onBackToList?.();
              }
            } catch (error) {
              toastError(error, { boundary: "mail-snooze" });
            }
          },
          onMarkDone: async (threadId: string) => {
            await runPlacementAction(
              async () => {
                const restore = await mailboxActions.markThreadDone(threadId);
                if (showDoneFeedback && restore !== undefined) {
                  const id = `mark-done:${crypto.randomUUID()}`;
                  toast.success("Marked Done.", {
                    action: {
                      label: "Return to Inbox",
                      onClick: () => {
                        toast.dismiss(id);
                        void runPlacementAction(
                          restore,
                          undefined,
                          "mail-placement"
                        );
                      },
                    },
                    id,
                  });
                }
              },
              onBackToList ??
                (activeMailbox === "inbox" ? onCloseExcluded : undefined),
              "mail-placement"
            );
          },
          onReturnToInbox: async (threadId: string) => {
            await runPlacementAction(
              async () => {
                await mailboxActions.returnThreadToInbox(threadId);
              },
              onBackToList ??
                (activeMailbox === "done" ? onCloseExcluded : undefined),
              "mail-placement"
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
              async () => {
                await mailboxActions.markThreadAsSpam(threadId);
              },
              activeMailbox === "spam" ? undefined : closeExcluded
            );
          },
        }
      : {}),
    ...(mailboxActions.canMoveToTrash
      ? {
          onMoveToTrash: async (threadId: string) => {
            await runPlacementAction(
              async () => {
                await mailboxActions.moveThreadToTrash(
                  threadId,
                  conversationFolder
                );
              },
              activeMailbox === "trash" ? undefined : closeExcluded
            );
          },
        }
      : {}),
    ...(mailboxActions.canMoveToInbox
      ? {
          onUnmarkAsSpam: async (threadId: string) => {
            await runPlacementAction(
              async () => {
                await mailboxActions.unmarkThreadAsSpam(threadId);
              },
              activeMailbox === undefined || activeMailbox === "spam"
                ? closeExcluded
                : undefined
            );
          },
          onUntrash: async (threadId: string) => {
            await runPlacementAction(
              async () => {
                await mailboxActions.untrashThread(threadId);
              },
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

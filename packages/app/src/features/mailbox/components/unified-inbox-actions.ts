"use client";

import type {
  BulkConversationOutcome,
  MailboxActions,
  MailboxPendingActions,
} from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import type { MessageListMailboxContext } from "@quieter/app/features/message-list/components/message-list-types";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type { MessageListItem } from "@quieter/app/lib/mail";

import type { MailUndoTicket } from "./mail-action-undo";

type MessageAction =
  | "markMessageAsRead"
  | "markMessageAsSpam"
  | "markMessageAsUnread"
  | "moveMessageToTrash"
  | "unmarkMessageAsSpam"
  | "unsubscribeFromMessage"
  | "untrashMessage";
type BulkAction =
  | "markThreadsDone"
  | "returnThreadsToInbox"
  | "deleteDrafts"
  | "deleteThreadsPermanently"
  | "markThreadsAsRead"
  | "markThreadsAsSpam"
  | "markThreadsAsUnread"
  | "moveThreadsToTrash"
  | "unmarkThreadsAsSpam"
  | "untrashThreads";

export const createUnifiedInboxActions = ({
  contextsByThreadId,
  originalThreadById,
  originalMessageById,
}: {
  contextsByThreadId: ReadonlyMap<string, MessageListMailboxContext>;
  originalThreadById: ReadonlyMap<string, ThreadListEntry>;
  originalMessageById: ReadonlyMap<string, MessageListItem>;
}): {
  mailboxActions: MailboxActions;
  mailboxContextsByThreadId: ReadonlyMap<string, MessageListMailboxContext>;
  pendingActions: MailboxPendingActions;
} => {
  const contextsByMessageId = new Map<string, MessageListMailboxContext>();
  for (const context of contextsByThreadId.values()) {
    for (const id of context.originalMessageIds.keys()) {
      contextsByMessageId.set(id, context);
    }
  }
  const runMessageAction = async (action: MessageAction, id: string) => {
    const context = contextsByMessageId.get(id);
    const message = originalMessageById.get(id);
    if (!context || !message) {
      throw new Error(
        "This message is no longer available. Refresh your inboxes."
      );
    }
    return await context.mailboxActions[action](message.id);
  };
  const getThreadSource = (id: string) => {
    const context = contextsByThreadId.get(id);
    const thread = originalThreadById.get(id);
    if (!context || !thread) {
      throw new Error(
        "This conversation is no longer available. Refresh your inboxes."
      );
    }
    return { actions: context.mailboxActions, threadId: thread.threadId };
  };
  const runBulkAction = async (
    action: BulkAction | "setThreadsImportance",
    threads: ThreadListEntry[],
    {
      important = false,
      undo,
    }: { important?: boolean; undo?: MailUndoTicket[] } = {}
  ) => {
    const undoArgs: [MailUndoTicket[]?] = undo === undefined ? [] : [undo];
    const groups = new Map<
      string,
      {
        context: MessageListMailboxContext;
        threads: ThreadListEntry[];
        scopedIds: Map<string, string>;
      }
    >();
    for (const selected of threads) {
      const context = contextsByThreadId.get(selected.threadId);
      const thread = originalThreadById.get(selected.threadId);
      if (!context || !thread) {
        throw new Error(
          "A selected conversation is no longer available. Refresh your inboxes."
        );
      }
      if (
        (action === "markThreadsAsRead" || action === "markThreadsAsUnread") &&
        !context.mailboxActions.canMarkRead
      ) {
        throw new Error("You cannot change read status in a selected inbox.");
      }
      if (
        (action === "markThreadsDone" || action === "returnThreadsToInbox") &&
        !context.mailboxActions.canSetPlacement
      ) {
        throw new Error("You cannot change placement in a selected inbox.");
      }
      if (
        (action === "markThreadsAsSpam" &&
          !context.mailboxActions.canMoveToSpam) ||
        (action === "deleteThreadsPermanently" &&
          !context.mailboxActions.canDeletePermanently) ||
        (action === "moveThreadsToTrash" &&
          !context.mailboxActions.canMoveToTrash) ||
        ((action === "unmarkThreadsAsSpam" || action === "untrashThreads") &&
          !context.mailboxActions.canMoveToInbox) ||
        (action === "setThreadsImportance" &&
          !context.mailboxActions.canSetImportance)
      ) {
        throw new Error(
          "You cannot update a conversation in a selected inbox."
        );
      }
      const group = groups.get(context.mailboxId) ?? {
        context,
        scopedIds: new Map(),
        threads: new Array<ThreadListEntry>(),
      };
      group.threads.push(thread);
      group.scopedIds.set(thread.threadId, selected.threadId);
      groups.set(context.mailboxId, group);
    }
    const outcome: BulkConversationOutcome = {
      appliedThreadIds: [],
      failed: 0,
      queuedJobs: [],
      uncertain: 0,
    };
    const results = await Promise.allSettled(
      [...groups.values()].map(
        async ({ context, scopedIds, threads: sourceThreads }) => {
          try {
            const result =
              action === "setThreadsImportance"
                ? await context.mailboxActions.setThreadsImportance(
                    sourceThreads,
                    important
                  )
                : await context.mailboxActions[action](
                    sourceThreads,
                    ...undoArgs
                  );
            const confirmedIds =
              result?.appliedThreadIds ??
              sourceThreads.map(({ threadId }) => threadId);
            for (const id of confirmedIds) {
              const scopedId = scopedIds.get(id);
              if (scopedId !== undefined) {
                outcome.appliedThreadIds.push(scopedId);
              }
            }
            outcome.failed += result?.failed ?? 0;
            if (result?.queuedJobs !== undefined) {
              outcome.queuedJobs?.push(...result.queuedJobs);
            }
            outcome.uncertain += result?.uncertain ?? 0;
          } catch (error) {
            outcome.failed += sourceThreads.length;
            throw error;
          }
        }
      )
    );
    const failure = results.find((result) => result.status === "rejected");
    if (
      failure &&
      (action === "deleteDrafts" ||
        (outcome.appliedThreadIds.length === 0 &&
          outcome.queuedJobs?.length === 0 &&
          outcome.uncertain === 0))
    ) {
      throw failure.reason instanceof Error
        ? failure.reason
        : new Error("Could not update some inboxes.", {
            cause: failure.reason,
          });
    }
    return outcome;
  };
  const mailboxActions: MailboxActions = {
    applyThreadSnooze: async (id, command, expectedVersion, attempt) => {
      const context = contextsByThreadId.get(id);
      const thread = originalThreadById.get(id);
      if (!context || !thread) {
        throw new Error(
          "This conversation is no longer available. Refresh your inboxes."
        );
      }
      await context.mailboxActions.applyThreadSnooze(
        thread.threadId,
        command,
        expectedVersion,
        attempt
      );
    },
    applyThreadsSnooze: async (threads, command, activeAttempt) => {
      const groups = new Map<
        string,
        {
          context: MessageListMailboxContext;
          scopedIds: Map<string, string>;
          threads: ThreadListEntry[];
        }
      >();
      for (const selected of threads) {
        const context = contextsByThreadId.get(selected.threadId);
        if (
          !context ||
          !originalThreadById.has(selected.threadId) ||
          !context.mailboxActions.canSetPlacement
        ) {
          throw new Error(
            "A selected conversation cannot be updated. Refresh your inboxes."
          );
        }
        const messages = new Map<string, MessageListItem>();
        for (const message of selected.messages) {
          const id = context.originalMessageIds.get(message.id);
          if (id === undefined) {
            throw new Error(
              "A selected message is no longer available. Refresh your inboxes."
            );
          }
          messages.set(message.id, {
            ...message,
            id,
            threadId: context.originalThreadId,
          });
        }
        const anchorMessage = messages.get(selected.anchorMessage.id);
        if (anchorMessage === undefined) {
          throw new Error(
            "A selected conversation is no longer available. Refresh your inboxes."
          );
        }
        const group = groups.get(context.mailboxId) ?? {
          context,
          scopedIds: new Map(),
          threads: new Array<ThreadListEntry>(),
        };
        group.scopedIds.set(context.originalThreadId, selected.threadId);
        group.threads.push({
          ...selected,
          anchorMessage,
          messages: [...messages.values()],
          threadId: context.originalThreadId,
        });
        groups.set(context.mailboxId, group);
      }
      const outcome: BulkConversationOutcome = {
        appliedThreadIds: [],
        failed: 0,
        uncertain: 0,
      };
      const results = await Promise.allSettled(
        [...groups.values()].map(
          async ({ context, scopedIds, threads: sourceThreads }) => {
            try {
              const result = await context.mailboxActions.applyThreadsSnooze(
                sourceThreads,
                command,
                activeAttempt
              );
              for (const id of result?.appliedThreadIds ?? scopedIds.keys()) {
                const scopedId = scopedIds.get(id);
                if (scopedId !== undefined) {
                  outcome.appliedThreadIds.push(scopedId);
                }
              }
              outcome.failed += result?.failed ?? 0;
              outcome.uncertain += result?.uncertain ?? 0;
            } catch (error) {
              outcome.failed += sourceThreads.length;
              if (
                activeAttempt &&
                !activeAttempt.pending.has(context.mailboxId)
              ) {
                activeAttempt.reopen = true;
              }
              throw error;
            }
          }
        )
      );
      const failure = results.find((result) => result.status === "rejected");
      if (
        failure &&
        (activeAttempt !== undefined ||
          (outcome.appliedThreadIds.length === 0 && outcome.uncertain === 0))
      ) {
        throw failure.reason;
      }
      return outcome;
    },
    get canDeletePermanently() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canDeletePermanently
      );
    },
    get canMarkRead() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canMarkRead
      );
    },
    get canMoveToInbox() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canMoveToInbox
      );
    },
    get canMoveToSpam() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canMoveToSpam
      );
    },
    get canMoveToTrash() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canMoveToTrash
      );
    },
    get canSetImportance() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canSetImportance
      );
    },
    get canSetPlacement() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.canSetPlacement
      );
    },
    deleteDraft: async (message) => {
      const context = contextsByMessageId.get(message.id);
      const original = originalMessageById.get(message.id);
      if (!context || !original) {
        throw new Error(
          "This draft is no longer available. Refresh your inboxes."
        );
      }
      await context.mailboxActions.deleteDraft(original);
    },
    deleteDrafts: async (threads) => {
      await runBulkAction("deleteDrafts", threads);
    },
    deleteThreadsPermanently: async (threads) =>
      await runBulkAction("deleteThreadsPermanently", threads),
    markMessageAsRead: async (id) => {
      await runMessageAction("markMessageAsRead", id);
    },
    markMessageAsSpam: async (id) => {
      await runMessageAction("markMessageAsSpam", id);
    },
    markMessageAsUnread: async (id) => {
      await runMessageAction("markMessageAsUnread", id);
    },
    markThreadAsRead: async (id, folder) => {
      const source = getThreadSource(id);
      await source.actions.markThreadAsRead(source.threadId, folder);
    },
    markThreadAsSpam: async (id, undo) => {
      const source = getThreadSource(id);
      await source.actions.markThreadAsSpam(source.threadId, undo);
    },
    markThreadAsUnread: async (id, folder) => {
      const source = getThreadSource(id);
      await source.actions.markThreadAsUnread(source.threadId, folder);
    },
    markThreadDone: async (id, undo) => {
      const source = getThreadSource(id);
      await source.actions.markThreadDone(source.threadId, undo);
    },
    markThreadsAsRead: async (threads) =>
      await runBulkAction("markThreadsAsRead", threads),
    markThreadsAsSpam: async (threads, undo) =>
      await runBulkAction("markThreadsAsSpam", threads, { undo }),
    markThreadsAsUnread: async (threads) =>
      await runBulkAction("markThreadsAsUnread", threads),
    markThreadsDone: async (threads, undo) =>
      await runBulkAction("markThreadsDone", threads, { undo }),
    moveMessageToTrash: async (id) => {
      await runMessageAction("moveMessageToTrash", id);
    },
    moveThreadToTrash: async (id, folder, undo) => {
      const source = getThreadSource(id);
      await source.actions.moveThreadToTrash(source.threadId, folder, undo);
    },
    moveThreadsToTrash: async (threads, undo) =>
      await runBulkAction("moveThreadsToTrash", threads, { undo }),
    get placementScope() {
      return [...contextsByThreadId.values()].some(
        (context) => context.mailboxActions.placementScope === "shared"
      )
        ? "shared"
        : "personal";
    },
    returnThreadToInbox: async (id, undo) => {
      const source = getThreadSource(id);
      await source.actions.returnThreadToInbox(source.threadId, undo);
    },
    returnThreadsToInbox: async (threads, undo) =>
      await runBulkAction("returnThreadsToInbox", threads, { undo }),
    setThreadImportance: async (id, important) => {
      const context = contextsByThreadId.get(id);
      const original = originalThreadById.get(id);
      if (!context || !original) {
        throw new Error("This conversation is no longer available.");
      }
      await context.mailboxActions.setThreadImportance(
        original.threadId,
        important
      );
    },
    setThreadsImportance: async (threads, important) =>
      await runBulkAction("setThreadsImportance", threads, { important }),
    unmarkMessageAsSpam: async (id) => {
      await runMessageAction("unmarkMessageAsSpam", id);
    },
    unmarkThreadAsSpam: async (id, undo) => {
      const source = getThreadSource(id);
      await source.actions.unmarkThreadAsSpam(source.threadId, undo);
    },
    unmarkThreadsAsSpam: async (threads, undo) =>
      await runBulkAction("unmarkThreadsAsSpam", threads, { undo }),
    unsubscribeFromMessage: async (id) =>
      (await runMessageAction("unsubscribeFromMessage", id)) === true,
    untrashMessage: async (id) => {
      await runMessageAction("untrashMessage", id);
    },
    untrashThread: async (id, undo) => {
      const source = getThreadSource(id);
      await source.actions.untrashThread(source.threadId, undo);
    },
    untrashThreads: async (threads, undo) =>
      await runBulkAction("untrashThreads", threads, { undo }),
    updateMessageLabels: async (id, changes) => {
      const context = contextsByMessageId.get(id);
      const original = originalMessageById.get(id);
      if (!context || !original) {
        throw new Error(
          "This message is no longer available. Refresh your inboxes."
        );
      }
      await context.mailboxActions.updateMessageLabels(original.id, changes);
    },
    updateThreadLabels: async (id, changes) => {
      const context = contextsByThreadId.get(id);
      const original = originalThreadById.get(id);
      if (!context || !original) {
        throw new Error(
          "This conversation is no longer available. Refresh your inboxes."
        );
      }
      await context.mailboxActions.updateThreadLabels(
        original.threadId,
        changes
      );
    },
    updateThreadsLabels: async (updates) => {
      const groups = new Map<
        string,
        {
          context: MessageListMailboxContext;
          updates: Parameters<
            MailboxActions["updateThreadsLabels"]
          >[0][number][];
        }
      >();
      for (const update of updates) {
        const context = contextsByThreadId.get(update.threadId);
        const original = originalThreadById.get(update.threadId);
        if (!context || !original) {
          throw new Error(
            "A selected conversation is no longer available. Refresh your inboxes."
          );
        }
        const group = groups.get(context.mailboxId) ?? { context, updates: [] };
        group.updates.push({ ...update, threadId: original.threadId });
        groups.set(context.mailboxId, group);
      }
      let firstError: unknown;
      for (const { context, updates: sourceUpdates } of groups.values()) {
        try {
          await context.mailboxActions.updateThreadsLabels(sourceUpdates);
        } catch (error) {
          firstError ??= error;
        }
      }
      if (firstError !== undefined) {
        throw firstError instanceof Error
          ? firstError
          : new Error("Could not update labels in some inboxes.", {
              cause: firstError,
            });
      }
    },
  };
  const pendingActions: MailboxPendingActions = {
    isMessageActionPending: (id) => {
      const context = id ? contextsByMessageId.get(id) : undefined;
      const original = id ? originalMessageById.get(id) : undefined;
      return (
        context !== undefined &&
        original !== undefined &&
        context.pendingActions.isMessageActionPending(original.id)
      );
    },
    isThreadActionPending: (id) => {
      const context = id ? contextsByThreadId.get(id) : undefined;
      const original = id ? originalThreadById.get(id) : undefined;
      return (
        context !== undefined &&
        original !== undefined &&
        context.pendingActions.isThreadActionPending(original.threadId)
      );
    },
  };
  const mailboxContextsByThreadId = new Map<
    string,
    MessageListMailboxContext
  >();
  const sharedActions = { ...mailboxActions };
  for (const [id, context] of contextsByThreadId) {
    mailboxContextsByThreadId.set(id, {
      ...context,
      mailboxActions: {
        ...sharedActions,
        get canDeletePermanently() {
          return context.mailboxActions.canDeletePermanently;
        },
        get canMarkRead() {
          return context.mailboxActions.canMarkRead;
        },
        get canMoveToInbox() {
          return context.mailboxActions.canMoveToInbox;
        },
        get canMoveToSpam() {
          return context.mailboxActions.canMoveToSpam;
        },
        get canMoveToTrash() {
          return context.mailboxActions.canMoveToTrash;
        },
        get canSetImportance() {
          return context.mailboxActions.canSetImportance;
        },
        get canSetPlacement() {
          return context.mailboxActions.canSetPlacement;
        },
        get placementScope() {
          return context.mailboxActions.placementScope;
        },
      },
      pendingActions,
    });
  }
  return { mailboxActions, mailboxContextsByThreadId, pendingActions };
};

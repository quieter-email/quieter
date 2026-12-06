"use client";

import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type {
  MailboxCategory,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import {
  applyBulkChangesInMailbox,
  applySnoozeInMailbox,
  updateMessageInMailbox,
  updateThreadInMailbox,
  deleteDraftInMailbox,
} from "@quieter/app/lib/mail/inbox-query/index";
import type { MailMetadataOperation } from "@quieter/app/lib/mail/inbox-query/index";
import { findMessagesInCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import type { MailCommand, MailMutationTarget } from "@quieter/mail/data-plane";
import { getMailConversationFolder } from "@quieter/mail/messages";
import type { MailConversationFolder } from "@quieter/mail/messages";
import type { MailSnoozeCommand, MailSnoozeState } from "@quieter/mail/snooze";
import type { QueryClient } from "@tanstack/react-query";

import { settleMailSnoozeRequest } from "../domain/mail-snooze";
import type {
  MailSnoozeAttempt,
  PendingMailSnoozeRequest,
} from "../domain/mail-snooze";
import type { MailUndoTicket } from "./mail-action-undo";

type LabelChangeSet = {
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

type ThreadLabelUpdate = LabelChangeSet & { threadId: string };

const BULK_ACTION_CONCURRENCY = 3;

const CONVERSATION_COMMAND_BATCH_SIZE = 25;
const MAX_PLACEMENT_MESSAGES = 1000;

export const getPlacementLimitReason = (
  threads: readonly Pick<ThreadListEntry, "messages">[]
) => {
  const messageCount = threads.reduce(
    (count, thread) => count + thread.messages.length,
    0
  );
  if (
    threads.length > MAX_PLACEMENT_MESSAGES ||
    messageCount > MAX_PLACEMENT_MESSAGES
  ) {
    return `Select up to ${MAX_PLACEMENT_MESSAGES.toLocaleString()} messages per inbox for Done or Return to Inbox.`;
  }
  return null;
};

export type BulkConversationOutcome = {
  appliedThreadIds: string[];
  failed: number;
  uncertain: number;
};

type MailboxActionHandlerArgs = {
  activeMailbox: MailboxCategory;
  activeSearchQuery: string;
  queryClient: QueryClient;
  refreshSearchResultsIfNeeded: () => Promise<void>;
  isMessageActionPending: (messageId: string | null | undefined) => boolean;
  isThreadActionPending: (threadId: string | null | undefined) => boolean;
  setMessageActionPending: (messageId: string, pending: boolean) => void;
  setMessageActionsPending: (messageIds: string[], pending: boolean) => void;
  setThreadActionPending: (threadId: string, pending: boolean) => void;
  setThreadActionsPending: (threadIds: string[], pending: boolean) => void;
  unsubscribeFromMessageMutation: (messageId: string) => Promise<boolean>;
  mailboxId: string;
};

export type MailboxPendingActions = {
  isMessageActionPending: (messageId: string | null | undefined) => boolean;
  isThreadActionPending: (threadId: string | null | undefined) => boolean;
};

const getUniqueIds = (ids: readonly string[]) => [
  ...new Set(
    ids.flatMap((id) => {
      const normalizedId = id.trim();
      return normalizedId ? [normalizedId] : [];
    })
  ),
];

export const createMailboxActionHandlers = ({
  activeMailbox,
  activeSearchQuery,
  queryClient,
  refreshSearchResultsIfNeeded,
  isMessageActionPending,
  isThreadActionPending,
  setMessageActionPending,
  setMessageActionsPending,
  setThreadActionPending,
  setThreadActionsPending,
  unsubscribeFromMessageMutation,
  mailboxId,
}: MailboxActionHandlerArgs) => {
  const runAction = async (
    scope: "message" | "thread",
    id: string,
    action: () => Promise<void>
  ) => {
    const isPending =
      scope === "message" ? isMessageActionPending : isThreadActionPending;
    if (isPending(id)) {
      return;
    }
    const setPending =
      scope === "message" ? setMessageActionPending : setThreadActionPending;

    setPending(id, true);
    try {
      await action();
    } finally {
      setPending(id, false);
    }
  };

  const runBulkAction = async ({
    action,
    ids,
    isPending,
    setPending,
  }: {
    action: (id: string) => Promise<void>;
    ids: readonly string[];
    isPending: (id: string) => boolean;
    setPending: (ids: string[], pending: boolean) => void;
  }) => {
    const actionableIds = getUniqueIds(ids).filter((id) => !isPending(id));
    if (actionableIds.length === 0) {
      return;
    }

    setPending(actionableIds, true);
    let actionError: unknown;
    let shouldRefreshSearchResults = false;

    try {
      let nextIndex = 0;
      await Promise.all(
        Array.from(
          { length: Math.min(BULK_ACTION_CONCURRENCY, actionableIds.length) },
          async () => {
            while (nextIndex < actionableIds.length) {
              const id = actionableIds[nextIndex];
              nextIndex += 1;
              if (!id) {
                continue;
              }

              try {
                // The worker pool intentionally serializes each lane while
                // keeping the overall bulk action concurrency bounded.
                await action(id);
                shouldRefreshSearchResults = true;
              } catch (error) {
                actionError ??= error;
              }
            }
          }
        )
      );
    } catch (error) {
      actionError = error;
    } finally {
      setPending(actionableIds, false);
    }

    if (shouldRefreshSearchResults) {
      try {
        await refreshSearchResultsIfNeeded();
      } catch (refreshError) {
        if (actionError === undefined) {
          throw refreshError instanceof Error
            ? refreshError
            : new Error("Refreshing search results failed.", {
                cause: refreshError,
              });
        }
      }
    }

    if (actionError !== undefined) {
      throw actionError instanceof Error
        ? actionError
        : new Error("Mailbox action failed.", { cause: actionError });
    }
  };

  const runMailboxMessageAction = async (
    messageId: string,
    operation: MailMetadataOperation
  ) => {
    await updateMessageInMailbox(
      {
        mailbox: activeMailbox,
        mailboxId,
        messageId,
        queryClient,
        searchQuery: activeSearchQuery,
      },
      operation
    );
  };
  const runMailboxThreadAction = async (
    threadId: string,
    operation: MailMetadataOperation
  ) => {
    await updateThreadInMailbox(
      { mailboxId, queryClient, threadId },
      operation
    );
  };
  const selectedMailboxCapabilities = () =>
    queryClient
      .getQueryData(mailboxesQueryOptions().queryKey)
      ?.groups.flatMap((group) => group.mailboxes)
      .find((mailbox) => mailbox.id === mailboxId)?.capabilities;

  const runConversationCommand = async (
    targets: MailMutationTarget[],
    command: MailCommand,
    undo?: MailUndoTicket[]
  ): Promise<BulkConversationOutcome> => {
    const outcome: BulkConversationOutcome = {
      appliedThreadIds: [],
      failed: 0,
      uncertain: 0,
    };
    const availableTargets = targets.filter(
      ({ threadId }) => !isThreadActionPending(threadId)
    );
    outcome.uncertain = targets.length - availableTargets.length;
    const threadIds = availableTargets.map(({ threadId }) => threadId);
    // Opening unread mail should leave its other actions available.
    const blocksThreadActions = command.kind !== "set-read";
    if (blocksThreadActions) {
      setThreadActionsPending(threadIds, true);
    }
    let firstError: unknown;
    const batchGroup = Symbol("conversation command");
    const applyBatch = async (batch: MailMutationTarget[]) => {
      try {
        const result = await applyBulkChangesInMailbox(
          queryClient,
          mailboxId,
          batch,
          command,
          { batchGroup, returnUnconfirmed: true }
        );
        if (result.undo !== undefined) {
          undo?.push({ ...result.undo, mailboxId });
        }
        const byThread = new Map(
          result.targets.map((target) => [target.threadId, target])
        );
        for (const { threadId } of batch) {
          const target = byThread.get(threadId);
          if (
            target?.status === "applied" &&
            result.receipt?.status !== "pending"
          ) {
            outcome.appliedThreadIds.push(threadId);
          } else if (
            result.receipt?.status === "pending" ||
            (target === undefined && result.receipt?.status === "uncertain") ||
            (target?.uncertainMessageIds?.length ?? 0) > 0
          ) {
            outcome.uncertain += 1;
          } else {
            outcome.failed += 1;
          }
        }
      } catch (error) {
        firstError ??= error;
        outcome.failed += batch.length;
      }
    };
    try {
      const batches: Promise<void>[] = [];
      for (
        let offset = 0;
        offset < availableTargets.length;
        offset += CONVERSATION_COMMAND_BATCH_SIZE
      ) {
        batches.push(
          applyBatch(
            availableTargets.slice(
              offset,
              offset + CONVERSATION_COMMAND_BATCH_SIZE
            )
          )
        );
      }
      await Promise.all(batches);
    } finally {
      if (blocksThreadActions) {
        setThreadActionsPending(threadIds, false);
      }
    }
    if (outcome.appliedThreadIds.length === 0 && firstError !== undefined) {
      throw firstError instanceof Error
        ? firstError
        : new Error("Could not update messages.", { cause: firstError });
    }
    return outcome;
  };

  const defaultConversationFolder: MailConversationFolder =
    activeMailbox === "spam" || activeMailbox === "trash"
      ? activeMailbox
      : "active";
  const runSingleConversationCommand = async (
    threadId: string,
    command: MailCommand,
    conversationFolder?: MailConversationFolder,
    undo?: MailUndoTicket[]
  ) => {
    const outcome = await runConversationCommand(
      [{ conversationFolder, messageIds: [], threadId }],
      command,
      undo
    );
    if (outcome.appliedThreadIds.length === 0) {
      throw new ORPCError("CONFLICT", {
        message:
          outcome.uncertain > 0
            ? "This action is still being confirmed. Refresh before trying again."
            : "Could not update this conversation. Refresh and try again.",
      });
    }
  };

  const runBulkMailboxCommand = async (
    threads: ThreadListEntry[],
    command: MailCommand,
    folder?: MailConversationFolder,
    undo?: MailUndoTicket[]
  ) =>
    await runConversationCommand(
      threads.map(({ anchorMessage, threadId }) => ({
        conversationFolder:
          command.kind === "set-importance"
            ? undefined
            : (folder ??
              getMailConversationFolder(anchorMessage) ??
              defaultConversationFolder),
        messageIds: [],
        threadId,
      })),
      command,
      undo
    );

  const setPlacement = async (
    targets: { threadId: string; messages: MessageListItem[] }[],
    placement: "done" | "inbox",
    undo?: MailUndoTicket[]
  ) => {
    const selectedMailbox = queryClient
      .getQueryData(mailboxesQueryOptions().queryKey)
      ?.groups.flatMap((group) => group.mailboxes)
      .find((mailbox) => mailbox.id === mailboxId);
    if (selectedMailbox?.capabilities.canSetPlacement !== true) {
      throw new ORPCError("FORBIDDEN", {
        message: "You cannot change placement in this inbox.",
      });
    }
    const placementLimitReason = getPlacementLimitReason(targets);
    if (placementLimitReason !== null) {
      throw new ORPCError("BAD_REQUEST", {
        message: placementLimitReason,
      });
    }
    if (targets.some((target) => isThreadActionPending(target.threadId))) {
      throw new ORPCError("CONFLICT", {
        message:
          "A selected conversation is still being updated. Wait for it to finish.",
      });
    }
    if (targets.length === 0) {
      return;
    }
    if (targets.some((target) => target.messages.length === 0)) {
      throw new ORPCError("CONFLICT", {
        message: "This conversation changed. Refresh it before trying again.",
      });
    }
    const threadIds = targets.map((target) => target.threadId);
    setThreadActionsPending(threadIds, true);
    try {
      const result = await applyBulkChangesInMailbox(
        queryClient,
        mailboxId,
        targets.map((target) => ({
          messageIds: getUniqueIds(
            target.messages.map((message) => message.id)
          ),
          threadId: target.threadId,
        })),
        { kind: "set-placement", placement }
      );
      if (result.undo !== undefined) {
        undo?.push({ ...result.undo, mailboxId });
      }
      const failure = result.targets.find(
        (target) => target.status === "failed"
      );
      if (failure) {
        throw new ORPCError("CONFLICT", {
          message:
            failure.message ??
            "Some conversations could not be updated. Refresh before trying again.",
        });
      }
    } finally {
      setThreadActionsPending(threadIds, false);
    }
  };

  const getCachedThreadPlacementTarget = (threadId: string) => {
    const thread = queryClient.getQueryData<ThreadMessagesResult>(
      getThreadQueryKey(mailboxId, threadId)
    );
    const messages = [
      ...(thread?.messages ?? []),
      ...findMessagesInCachedMailboxQueries(
        queryClient,
        mailboxId,
        (message) => message.threadId === threadId
      ),
    ];
    return { messages, threadId };
  };

  const applySnooze = async (
    targets: {
      threadId: string;
      messages: MessageListItem[];
      snooze?: MailSnoozeState;
      expectedVersion?: number | null;
    }[],
    command: MailSnoozeCommand,
    activeAttempt?: MailSnoozeAttempt
  ) => {
    const attempt: MailSnoozeAttempt = activeAttempt ?? {
      pending: new Map(),
      reopen: false,
    };
    const mailbox = queryClient
      .getQueryData(mailboxesQueryOptions().queryKey)
      ?.groups.flatMap((group) => group.mailboxes)
      .find((candidate) => candidate.id === mailboxId);
    if (mailbox?.capabilities.canSetPlacement !== true) {
      throw new ORPCError("FORBIDDEN", {
        message: "You cannot change placement in this inbox.",
      });
    }
    if (targets.some((target) => isThreadActionPending(target.threadId))) {
      throw new ORPCError("CONFLICT", {
        message:
          "A selected conversation is still being updated. Wait for it to finish.",
      });
    }
    if (targets.length === 0) {
      return;
    }
    const request: PendingMailSnoozeRequest = {
      openThreadIds: new Set(targets.map((target) => target.threadId)),
      requestId: crypto.randomUUID(),
      targets: targets.map((target) => {
        const states = [
          target.snooze,
          ...target.messages.map((message) => message.snooze),
        ].filter((state): state is MailSnoozeState => state !== undefined);
        const state = states
          .toSorted((left, right) => right.version - left.version)
          .at(0);
        return {
          expectedVersion:
            target.expectedVersion === undefined
              ? (state?.version ?? null)
              : target.expectedVersion,
          messageIds:
            command.kind === "snooze"
              ? getUniqueIds(
                  target.messages.flatMap((message) => [
                    message.id,
                    ...(message.threadInboxIncomingMessageIds ?? []),
                  ])
                )
              : [],
          threadId: target.threadId,
        };
      }),
    };
    const refresh = async (threadIds: string[]) => {
      attempt.reopen = true;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["messages", mailboxId] }),
        ...threadIds.map(async (threadId) => {
          await queryClient.invalidateQueries({
            queryKey: getThreadQueryKey(mailboxId, threadId),
          });
        }),
      ]);
    };
    const resume = async (pending: PendingMailSnoozeRequest) => {
      const threadIds = [...pending.openThreadIds];
      setThreadActionsPending(threadIds, true);
      try {
        const result = await applySnoozeInMailbox(
          queryClient,
          mailboxId,
          pending.targets,
          command,
          pending.requestId,
          pending.openThreadIds
        ).catch(async (error: unknown) => {
          if (
            !attempt.pending.has(mailboxId) &&
            error instanceof ORPCError &&
            typeof error.code === "string" &&
            [
              "BAD_REQUEST",
              "CONFLICT",
              "FORBIDDEN",
              "NOT_FOUND",
              "RATE_LIMITED",
              "UNAUTHORIZED",
            ].includes(error.code)
          ) {
            await refresh(threadIds);
          } else {
            attempt.pending.set(mailboxId, async () => {
              await resume(pending);
            });
          }
          throw error;
        });
        const settled = settleMailSnoozeRequest(pending, result);
        const next = settled.pending;
        if (next === undefined) {
          attempt.pending.delete(mailboxId);
        } else {
          attempt.pending.set(mailboxId, async () => {
            await resume(next);
          });
        }
        if (settled.refreshThreadIds.length > 0) {
          await refresh(settled.refreshThreadIds);
        }
        if (settled.failure) {
          throw new ORPCError("CONFLICT", {
            message:
              settled.failure.message ??
              (next === undefined
                ? "Some conversations could not be updated."
                : "Some changes are still being confirmed."),
          });
        }
      } finally {
        setThreadActionsPending(threadIds, false);
      }
    };
    await resume(request);
  };

  const deleteDraft = async (message: MessageListItem) => {
    const { draftId } = message;
    if (!draftId) {
      return;
    }

    await runAction("message", message.id, async () => {
      await deleteDraftInMailbox(
        queryClient,
        mailboxId,
        activeMailbox,
        activeSearchQuery,
        message.id,
        draftId,
        message.baseRevision
      );
      await refreshSearchResultsIfNeeded();
    });
  };

  const deleteDrafts = async (threads: ThreadListEntry[]) => {
    const draftsByMessageId = new Map(
      threads.flatMap((thread) => {
        const message = thread.anchorMessage;
        return message.draftId ? [[message.id, message] as const] : [];
      })
    );

    await runBulkAction({
      action: async (messageId) => {
        const message = draftsByMessageId.get(messageId);
        if (!message?.draftId) {
          return;
        }
        await deleteDraftInMailbox(
          queryClient,
          mailboxId,
          activeMailbox,
          activeSearchQuery,
          messageId,
          message.draftId,
          message.baseRevision
        );
      },
      ids: [...draftsByMessageId.keys()],
      isPending: isMessageActionPending,
      setPending: setMessageActionsPending,
    });
  };

  return {
    applyThreadSnooze: async (
      threadId: string,
      command: MailSnoozeCommand,
      expectedVersion?: number | null,
      attempt?: MailSnoozeAttempt
    ) => {
      const thread = queryClient.getQueryData<ThreadMessagesResult>(
        getThreadQueryKey(mailboxId, threadId)
      );
      await applySnooze(
        [
          {
            expectedVersion,
            messages: [
              ...(thread?.messages ?? []),
              ...findMessagesInCachedMailboxQueries(
                queryClient,
                mailboxId,
                (message) => message.threadId === threadId
              ),
            ],
            snooze: thread?.snooze,
            threadId,
          },
        ],
        command,
        attempt
      );
    },
    applyThreadsSnooze: async (
      threads: ThreadListEntry[],
      command: MailSnoozeCommand,
      attempt?: MailSnoozeAttempt
    ) => {
      await applySnooze(threads, command, attempt);
    },
    get canMarkRead() {
      return selectedMailboxCapabilities()?.canMarkRead === true;
    },
    get canMoveToInbox() {
      return selectedMailboxCapabilities()?.canMoveToInbox === true;
    },
    get canMoveToSpam() {
      return selectedMailboxCapabilities()?.canMoveToSpam === true;
    },
    get canMoveToTrash() {
      return selectedMailboxCapabilities()?.canMoveToTrash === true;
    },
    get canSetImportance() {
      return selectedMailboxCapabilities()?.canSetImportance === true;
    },
    get canSetPlacement() {
      return selectedMailboxCapabilities()?.canSetPlacement === true;
    },
    deleteDraft,
    deleteDrafts,
    markMessageAsRead: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "read");
    },
    markMessageAsSpam: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "spam");
    },
    markMessageAsUnread: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "unread");
    },
    markThreadAsRead: async (
      threadId: string,
      folder: MailConversationFolder = defaultConversationFolder
    ) => {
      await runSingleConversationCommand(
        threadId,
        { kind: "set-read", read: true },
        folder
      );
    },
    markThreadAsSpam: async (threadId: string, undo?: MailUndoTicket[]) => {
      await runSingleConversationCommand(
        threadId,
        { destination: "spam", kind: "move" },
        "active",
        undo
      );
    },
    markThreadAsUnread: async (
      threadId: string,
      folder: MailConversationFolder = defaultConversationFolder
    ) => {
      await runSingleConversationCommand(
        threadId,
        { kind: "set-read", read: false },
        folder
      );
    },
    markThreadDone: async (
      threadId: string,
      undo?: MailUndoTicket[]
    ): Promise<(() => Promise<void>) | undefined> => {
      await setPlacement(
        [getCachedThreadPlacementTarget(threadId)],
        "done",
        undo
      );
      return undefined;
    },
    markThreadsAsRead: async (threads: ThreadListEntry[]) =>
      await runBulkMailboxCommand(threads, {
        kind: "set-read",
        read: true,
      }),
    markThreadsAsSpam: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) =>
      await runBulkMailboxCommand(
        threads,
        { destination: "spam", kind: "move" },
        undefined,
        undo
      ),
    markThreadsAsUnread: async (threads: ThreadListEntry[]) =>
      await runBulkMailboxCommand(threads, {
        kind: "set-read",
        read: false,
      }),
    markThreadsDone: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) => {
      await setPlacement(threads, "done", undo);
    },
    moveMessageToTrash: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "trash");
    },
    moveThreadToTrash: async (
      threadId: string,
      folder: MailConversationFolder = defaultConversationFolder,
      undo?: MailUndoTicket[]
    ) => {
      await runSingleConversationCommand(
        threadId,
        { destination: "trash", kind: "move" },
        folder,
        undo
      );
    },
    moveThreadsToTrash: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) =>
      await runBulkMailboxCommand(
        threads,
        { destination: "trash", kind: "move" },
        undefined,
        undo
      ),
    get placementScope(): "personal" | "shared" {
      return queryClient
        .getQueryData(mailboxesQueryOptions().queryKey)
        ?.groups.flatMap((group) => group.mailboxes)
        .find((mailbox) => mailbox.id === mailboxId)?.hasOtherAccess === true
        ? "shared"
        : "personal";
    },
    returnThreadToInbox: async (threadId: string, undo?: MailUndoTicket[]) => {
      await setPlacement(
        [getCachedThreadPlacementTarget(threadId)],
        "inbox",
        undo
      );
    },
    returnThreadsToInbox: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) => {
      await setPlacement(threads, "inbox", undo);
    },
    setThreadImportance: async (threadId: string, important: boolean) => {
      await runSingleConversationCommand(threadId, {
        important,
        kind: "set-importance",
      });
    },
    setThreadsImportance: async (
      threads: ThreadListEntry[],
      important: boolean
    ) =>
      await runBulkMailboxCommand(threads, {
        important,
        kind: "set-importance",
      }),
    unmarkMessageAsSpam: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "unspam");
    },
    unmarkThreadAsSpam: async (threadId: string, undo?: MailUndoTicket[]) => {
      await runSingleConversationCommand(
        threadId,
        { destination: "inbox", kind: "move" },
        "spam",
        undo
      );
    },
    unmarkThreadsAsSpam: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) =>
      await runBulkMailboxCommand(
        threads,
        { destination: "inbox", kind: "move" },
        "spam",
        undo
      ),
    unsubscribeFromMessage: async (messageId: string) => {
      if (isMessageActionPending(messageId)) {
        return false;
      }
      setMessageActionPending(messageId, true);
      try {
        return await unsubscribeFromMessageMutation(messageId);
      } catch (error) {
        toastError(error, { boundary: "unsubscribe" });
        return false;
      } finally {
        setMessageActionPending(messageId, false);
      }
    },
    untrashMessage: async (messageId: string) => {
      await runMailboxMessageAction(messageId, "untrash");
    },
    untrashThread: async (threadId: string, undo?: MailUndoTicket[]) => {
      await runSingleConversationCommand(
        threadId,
        { destination: "inbox", kind: "move" },
        "trash",
        undo
      );
    },
    untrashThreads: async (
      threads: ThreadListEntry[],
      undo?: MailUndoTicket[]
    ) =>
      await runBulkMailboxCommand(
        threads,
        { destination: "inbox", kind: "move" },
        "trash",
        undo
      ),
    updateMessageLabels: async (messageId: string, changes: LabelChangeSet) => {
      await runMailboxMessageAction(messageId, changes);
    },
    updateThreadLabels: async (threadId: string, changes: LabelChangeSet) => {
      await runMailboxThreadAction(threadId, changes);
    },
    updateThreadsLabels: async (updates: readonly ThreadLabelUpdate[]) => {
      const byThread = new Map(
        updates.map(({ threadId, ...changes }) => [threadId, changes])
      );
      await runBulkAction({
        action: async (threadId) => {
          const changes = byThread.get(threadId);
          if (changes !== undefined) {
            await runMailboxThreadAction(threadId, changes);
          }
        },
        ids: [...byThread.keys()],
        isPending: isThreadActionPending,
        setPending: setThreadActionsPending,
      });
    },
  };
};

type ProductionMailboxActions = ReturnType<typeof createMailboxActionHandlers>;
type BulkConversationAction =
  | "markThreadsAsRead"
  | "markThreadsAsSpam"
  | "markThreadsAsUnread"
  | "moveThreadsToTrash"
  | "setThreadsImportance"
  | "unmarkThreadsAsSpam"
  | "untrashThreads";

export type MailboxActions = Omit<
  ProductionMailboxActions,
  BulkConversationAction
> & {
  [Action in BulkConversationAction]: (
    ...args: Parameters<ProductionMailboxActions[Action]>
  ) => Promise<BulkConversationOutcome> | Promise<void>;
};

import { ORPCError } from "@orpc/server";
import type {
  MailCommandFollowUp,
  MailCommandResult,
  MailCommandSnoozeVersion,
  MailPlacementUndoEffect,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import type { GmailMetadataChange } from "@quieter/gmail";
import {
  batchModifyMessages,
  mutateGmailMessage,
  mutateGmailThread,
  getGmailMessageThreadAssociations,
  getGmailCapturedSnapshot,
  getGmailConversationMessageAssociations,
  isGmailServiceError,
} from "@quieter/gmail";
import type { MailMutationResult } from "@quieter/mail/data-plane";
import {
  getMailConversationFolder,
  isIncomingConversationMessage,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";

import { callGmail } from "../gmail-request";
import type { MailRequestContext } from "../gmail-request";
import {
  getUncapturedGmailMessageIds,
  refreshGmailCapturedMessageMetadata,
  writeGmailCapturedMessage,
} from "../mail-capture";
import { setMailImportance } from "../mail-importance";
import { publishMailUpdate } from "../mail-updates";
import { assertAccessibleMailbox } from "../mailbox/service";
import {
  updateManagedThreadLabels,
  updateSingleManagedMessageLabels,
} from "../managed-mail/labels/service";
import {
  setManagedMessageMailboxState,
  setManagedMessageReadState,
  setManagedThreadMailboxState,
  setManagedThreadReadState,
  applyManagedMessageChanges,
} from "../managed-mail/messages/service";
import {
  executeMailCommandWithReceipt,
  isRejectedGmailWrite,
} from "./command-receipt";
import type { MailCommandExecution } from "./command-receipt";
import {
  learnAiMemoryFromGmailAction,
  learnAiMemoryFromMailAction,
  recordLabelFeedback,
} from "./feedback";
import type { MailInputs } from "./inputs";
import {
  applyMailPlacement,
  readMailCommandSnoozes,
  supersedePendingMailPlacement,
} from "./placement";
import { authorizeMailPlacement } from "./placement-access";
import { confirmGmailUndoEffects, getGmailUndoLabels } from "./undo-evidence";

type MetadataOperation =
  | "read"
  | "unread"
  | "trash"
  | "untrash"
  | {
      addLabelIds?: string[];
      removeLabelIds?: string[];
    };

type MessageMutationArgs = {
  context: MailRequestContext;
  input: { mailboxId: string; messageId: string };
};

const recordMetadataAction = async (
  {
    accessToken,
    context,
    labelFeedback,
    input,
  }: {
    accessToken?: string;
    context: MailRequestContext;
    labelFeedback?: Awaited<ReturnType<typeof recordLabelFeedback>>;
    input: { mailboxId: string };
  },
  operation: MetadataOperation | `move:${string}`,
  messageIds: string[]
) => {
  if (messageIds.length === 0) {
    return;
  }
  let actionName = typeof operation === "string" ? operation : "labels_changed";
  if (typeof operation !== "string") {
    const [destination, conflictingDestination] = [
      { destination: "trash", labelId: MAILBOX_LABELS.trash },
      { destination: "spam", labelId: MAILBOX_LABELS.spam },
      { destination: "inbox", labelId: MAILBOX_LABELS.inbox },
    ].filter(
      ({ labelId }) => operation.addLabelIds?.includes(labelId) === true
    );
    if (destination !== undefined && conflictingDestination === undefined) {
      actionName = `move:${destination.destination}`;
    }
  }
  if (actionName === "move:spam") {
    return;
  }
  const action = {
    action: actionName,
    mailboxId: input.mailboxId,
    messageIds,
    metadata: {
      ...(typeof operation === "string"
        ? {}
        : {
            addedLabelIds: (operation.addLabelIds ?? []).join(","),
            removedLabelIds: (operation.removeLabelIds ?? []).join(","),
          }),
      ...labelFeedback,
    },
    targetCount: messageIds.length,
    userId: context.userId,
  };
  if (accessToken) {
    await learnAiMemoryFromGmailAction({ ...action, accessToken });
  } else {
    const { queueMailboxMessageMemory } = await import("../ai-memory-capture");
    await queueMailboxMessageMemory({
      mailboxId: input.mailboxId,
      messageIds,
      userId: context.userId,
    });
    await learnAiMemoryFromMailAction(action);
  }
};

const runMailMetadataFollowUp = async (work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    reportError(error, { operation: "mail-command-metadata" });
  }
};

const mutateMessage = async (
  { context, input }: MessageMutationArgs,
  operation: MetadataOperation
) => {
  const selectedMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: context.userId,
  });
  const supersedesPlacement =
    operation === "trash" ||
    operation === "untrash" ||
    (typeof operation === "object" &&
      [
        ...(operation.addLabelIds ?? []),
        ...(operation.removeLabelIds ?? []),
      ].some((label) => ["INBOX", "SPAM", "TRASH"].includes(label)));
  const reopensInbox =
    operation === "untrash" ||
    (typeof operation === "object" &&
      operation.addLabelIds?.includes("INBOX") === true);
  if (supersedesPlacement) {
    await supersedePendingMailPlacement({
      context,
      mailboxId: input.mailboxId,
      messageId: input.messageId,
      retireSnoozes: false,
    });
  }
  if (selectedMailbox.provider === "managed") {
    const authorizedInput = { ...input, userId: context.userId };
    if (operation === "read" || operation === "unread") {
      const result = await setManagedMessageReadState({
        ...authorizedInput,
        read: operation === "read",
      });
      if (!result.labelIds.includes(MAILBOX_LABELS.spam)) {
        await recordMetadataAction({ context, input }, operation, [result.id]);
      }
      return result;
    }
    if (operation === "trash" || operation === "untrash") {
      const result = await setManagedMessageMailboxState({
        ...authorizedInput,
        state: operation === "trash" ? "trash" : "active",
      });
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        matchHiddenMessageIdsOnly: !reopensInbox,
        messageId: input.messageId,
        retireSnoozes: true,
      });
      await recordMetadataAction({ context, input }, operation, [result.id]);
      return result;
    }
    const result = await updateSingleManagedMessageLabels({
      ...authorizedInput,
      ...operation,
    });
    if (supersedesPlacement) {
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        matchHiddenMessageIdsOnly: !reopensInbox,
        messageId: input.messageId,
        retireSnoozes: true,
      });
    }
    if (result.labelIds.includes(MAILBOX_LABELS.spam)) {
      return result;
    }
    const labelFeedback = await recordLabelFeedback({
      ...operation,
      mailboxId: input.mailboxId,
      providerMessageIds: [result.id],
      userId: context.userId,
    });
    await recordMetadataAction({ context, input, labelFeedback }, operation, [
      result.id,
    ]);
    return result;
  }
  return await callGmail(context, input.mailboxId, async (accessToken) => {
    let change: GmailMetadataChange;
    if (operation === "read") {
      change = { removeLabelIds: ["UNREAD"] };
    } else if (operation === "unread") {
      change = { addLabelIds: ["UNREAD"] };
    } else {
      change = operation;
    }
    const result = await mutateGmailMessage(
      accessToken,
      input.messageId,
      change
    );
    await runMailMetadataFollowUp(async () => {
      if (supersedesPlacement) {
        await supersedePendingMailPlacement({
          context,
          mailboxId: input.mailboxId,
          matchHiddenMessageIdsOnly: !reopensInbox,
          messageId: result.id,
          retireSnoozes: true,
        });
      }
      await refreshGmailCapturedMessageMetadata({
        accessToken,
        mailboxId: input.mailboxId,
        messageIds: [result.id],
      });
      const memoryMessageIds = result.labelIds.includes(MAILBOX_LABELS.spam)
        ? []
        : [result.id];
      const labelFeedback =
        typeof operation === "string"
          ? undefined
          : await recordLabelFeedback({
              ...operation,
              mailboxId: input.mailboxId,
              providerMessageIds: memoryMessageIds,
              userId: context.userId,
            });
      await recordMetadataAction(
        { accessToken, context, input, labelFeedback },
        operation,
        memoryMessageIds
      );
    });
    return result;
  });
};

type ThreadMutationArgs = {
  context: MailRequestContext;
  input: { mailboxId: string; threadId: string };
};

const mutateThread = async (
  { context, input }: ThreadMutationArgs,
  operation: MetadataOperation
) => {
  const selectedMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: context.userId,
  });
  const supersedesPlacement =
    operation === "trash" ||
    operation === "untrash" ||
    (typeof operation === "object" &&
      [
        ...(operation.addLabelIds ?? []),
        ...(operation.removeLabelIds ?? []),
      ].some((label) => ["INBOX", "SPAM", "TRASH"].includes(label)));
  if (supersedesPlacement) {
    await supersedePendingMailPlacement({
      context,
      mailboxId: input.mailboxId,
      retireSnoozes: false,
      threadIds: [input.threadId],
    });
  }
  if (selectedMailbox.provider === "managed") {
    const authorizedInput = { ...input, userId: context.userId };
    if (operation === "read" || operation === "unread") {
      const result = await setManagedThreadReadState({
        ...authorizedInput,
        read: operation === "read",
      });
      await recordMetadataAction(
        { context, input },
        operation,
        result.messages
          .filter((message) => !message.labelIds.includes(MAILBOX_LABELS.spam))
          .map((message) => message.id)
      );
      return result;
    }
    if (operation === "trash" || operation === "untrash") {
      const result = await setManagedThreadMailboxState({
        ...authorizedInput,
        state: operation === "trash" ? "trash" : "active",
      });
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        retireSnoozes: true,
        threadIds: [input.threadId],
      });
      await recordMetadataAction(
        { context, input },
        operation,
        result.messages.map((message) => message.id)
      );
      return result;
    }
    const result = await updateManagedThreadLabels({
      ...authorizedInput,
      ...operation,
    });
    if (supersedesPlacement) {
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        retireSnoozes: true,
        threadIds: [input.threadId],
      });
    }
    const memoryMessageIds = result.messages
      .filter((message) => !message.labelIds.includes(MAILBOX_LABELS.spam))
      .map((message) => message.id);
    const labelFeedback = await recordLabelFeedback({
      ...operation,
      mailboxId: input.mailboxId,
      providerMessageIds: memoryMessageIds,
      userId: context.userId,
    });
    await recordMetadataAction(
      { context, input, labelFeedback },
      operation,
      memoryMessageIds
    );
    return result;
  }
  return await callGmail(context, input.mailboxId, async (accessToken) => {
    let change: GmailMetadataChange;
    if (operation === "read") {
      change = { removeLabelIds: ["UNREAD"] };
    } else if (operation === "unread") {
      change = { addLabelIds: ["UNREAD"] };
    } else {
      change = operation;
    }
    const result = await mutateGmailThread(accessToken, input.threadId, change);
    await runMailMetadataFollowUp(async () => {
      if (supersedesPlacement) {
        await supersedePendingMailPlacement({
          context,
          mailboxId: input.mailboxId,
          retireSnoozes: true,
          threadIds: [input.threadId],
        });
      }
      await refreshGmailCapturedMessageMetadata({
        accessToken,
        mailboxId: input.mailboxId,
        messageIds: result.messages.map((message) => message.id),
      });
      const memoryMessageIds = result.messages
        .filter((message) => !message.labelIds.includes(MAILBOX_LABELS.spam))
        .map((message) => message.id);
      const labelFeedback =
        typeof operation === "string"
          ? undefined
          : await recordLabelFeedback({
              ...operation,
              mailboxId: input.mailboxId,
              providerMessageIds: memoryMessageIds,
              userId: context.userId,
            });
      await recordMetadataAction(
        { accessToken, context, input, labelFeedback },
        operation,
        memoryMessageIds
      );
    });
    return result;
  });
};

const finishMailCommand = async (
  work: MailCommandFollowUp,
  execution: MailCommandExecution,
  context: MailRequestContext,
  mailboxId: string,
  gmail?: { accessToken: string; signal?: AbortSignal; resume?: true }
): Promise<MailCommandResult> => {
  const retire = async (snoozes: MailCommandSnoozeVersion[]) => {
    if (snoozes.length > 0) {
      await supersedePendingMailPlacement({
        context,
        mailboxId,
        snoozes,
        threadIds: snoozes.map(({ threadId }) => threadId),
      });
    }
  };
  if (work.kind !== "restore-inbox") {
    await retire(work.snoozes);
    return work.result;
  }
  const collectAppliedSnoozes = (result: MailCommandResult) => {
    const threads = new Set(
      result.targets.flatMap((target) =>
        (target.appliedMessageIds?.length ?? 0) +
          (target.untrashedMessageIds?.length ?? 0) >
        0
          ? [target.threadId]
          : []
      )
    );
    return work.snoozes.filter(({ threadId }) => threads.has(threadId));
  };
  await retire(collectAppliedSnoozes(work.result));
  const restore = async (accessToken: string, signal?: AbortSignal) => {
    const restored = new Set<string>();
    let remaining = work.messages.map(({ id }) => id);
    if (gmail === undefined || gmail.resume === true) {
      const messages = await getGmailMessageThreadAssociations(
        accessToken,
        remaining,
        signal
      );
      const labelsById = new Map(
        messages.map(({ id, labelIds }) => [id, labelIds ?? []])
      );
      remaining = work.messages.flatMap(({ id, wasSpam }) => {
        const labels = labelsById.get(id);
        if (labels === undefined || labels.includes("TRASH")) {
          return [];
        }
        if (labels.includes("INBOX") && !labels.includes("SPAM")) {
          restored.add(id);
          return [];
        }
        return labels.includes("SPAM") === wasSpam ? [id] : [];
      });
    }
    if (remaining.length > 0) {
      signal?.throwIfAborted();
      await execution.dispatch(
        async () =>
          await batchModifyMessages(
            accessToken,
            remaining,
            { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
            signal
          )
      );
      for (const id of remaining) {
        restored.add(id);
      }
    }
    const validTargetIndexes = new Set(work.validTargetIndexes);
    const result = {
      ...work.result,
      targets: work.result.targets.map(
        (target, index): MailMutationResult["targets"][number] => {
          if (!validTargetIndexes.has(index)) {
            return target;
          }
          const restoredIds =
            target.failedMessageIds?.filter((id) => restored.has(id)) ?? [];
          const failedMessageIds =
            target.failedMessageIds?.filter((id) => !restored.has(id)) ?? [];
          return {
            ...target,
            appliedMessageIds: [
              ...(target.appliedMessageIds ?? []),
              ...restoredIds,
            ],
            failedMessageIds,
            status:
              failedMessageIds.length +
                (target.uncertainMessageIds?.length ?? 0) ===
              0
                ? "applied"
                : "failed",
            untrashedMessageIds: target.untrashedMessageIds?.filter(
              (id) => !restored.has(id)
            ),
          };
        }
      ),
    };
    const appliedIds = new Set(
      result.targets.flatMap((target) => target.appliedMessageIds ?? [])
    );
    result.undoEffects = await confirmGmailUndoEffects({
      accessToken,
      effects: result.undoEffects?.filter(({ id }) => appliedIds.has(id)),
      signal,
    });
    const snoozes = collectAppliedSnoozes(result);
    if (snoozes.length > 0) {
      await execution.saveFollowUp({ kind: "retire-snoozes", result, snoozes });
      await retire(snoozes);
    }
    return result;
  };
  return gmail === undefined
    ? await callGmail(context, mailboxId, restore)
    : await restore(gmail.accessToken, gmail.signal);
};

const applyMailChanges = async ({
  context,
  execution,
  input,
  selectedMailbox,
}: {
  context: MailRequestContext;
  execution?: MailCommandExecution;
  input: MailInputs["applyChanges"];
  selectedMailbox: Awaited<ReturnType<typeof assertAccessibleMailbox>>;
}): Promise<MailCommandResult> => {
  if (execution?.followUp !== undefined) {
    return await finishMailCommand(
      execution.followUp,
      execution,
      context,
      input.mailboxId
    );
  }
  const dispatch = async <T>(write: () => Promise<T>): Promise<T> =>
    await (execution === undefined ? write() : execution.dispatch(write));
  if (input.command.kind === "set-placement") {
    const { command } = input;
    return await dispatch(
      async () =>
        await applyMailPlacement({
          captureUndo: execution !== undefined,
          context,
          input: { ...input, command },
        })
    );
  }
  const supersedesPlacement =
    input.command.kind === "move" ||
    (input.command.kind === "set-labels" &&
      [...input.command.addIds, ...input.command.removeIds].some((label) =>
        ["INBOX", "SPAM", "TRASH"].includes(label)
      ));
  const targetedThreadIds = input.targets.map(({ threadId }) => threadId);
  const snoozes =
    supersedesPlacement && execution !== undefined
      ? await readMailCommandSnoozes(input.mailboxId, targetedThreadIds)
      : [];
  const snoozedThreads = new Set(snoozes.map(({ threadId }) => threadId));
  const supersedeBeforeWrite = async (threadIds: string[]) => {
    if (supersedesPlacement) {
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        retireSnoozes: false,
        threadIds,
      });
    }
  };
  const finishSnoozes = async (
    result: MailMutationResult,
    affectedThreadIds: string[]
  ) => {
    if (affectedThreadIds.length === 0) {
      return;
    }
    if (execution === undefined) {
      await supersedePendingMailPlacement({
        context,
        mailboxId: input.mailboxId,
        threadIds: affectedThreadIds,
      });
      return;
    }
    const affected = new Set(affectedThreadIds);
    const work: MailCommandFollowUp = {
      kind: "retire-snoozes",
      result,
      snoozes: snoozes.filter(({ threadId }) => affected.has(threadId)),
    };
    if (work.snoozes.length > 0) {
      await execution.saveFollowUp(work);
      await finishMailCommand(work, execution, context, input.mailboxId);
    }
  };
  if (input.command.kind === "set-importance") {
    const { important } = input.command;
    if (selectedMailbox.provider !== "gmail") {
      return await dispatch(
        async () =>
          await setMailImportance({
            actorUserId: context.userId,
            important,
            mailboxId: input.mailboxId,
            targets: input.targets,
          })
      );
    }
    const targets = await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) => {
        const associations = await getGmailConversationMessageAssociations(
          accessToken,
          input.targets.map(({ threadId }) => threadId),
          signal
        );
        const incomingIds = new Set(
          associations.filter(isIncomingConversationMessage).map(({ id }) => id)
        );
        const associationsByThread = Map.groupBy(
          associations,
          ({ threadId }) => threadId
        );
        const eligibleTargets = input.targets.flatMap((target) => {
          const members = associationsByThread.get(target.threadId) ?? [];
          const memberIds = new Set(members.map(({ id }) => id));
          if (target.messageIds.some((id) => !memberIds.has(id))) {
            return [];
          }
          const messageIds = (
            target.messageIds.length > 0 ? target.messageIds : [...memberIds]
          ).filter((id) => incomingIds.has(id));
          return messageIds.length === 0 ? [] : [{ ...target, messageIds }];
        });
        const uncaptured = await getUncapturedGmailMessageIds(
          input.mailboxId,
          eligibleTargets.flatMap(({ messageIds }) => messageIds)
        );
        for (let offset = 0; offset < uncaptured.length; offset += 4) {
          await Promise.all(
            uncaptured.slice(offset, offset + 4).map(async (messageId) => {
              try {
                const snapshot = await getGmailCapturedSnapshot(
                  accessToken,
                  messageId,
                  signal
                );
                await writeGmailCapturedMessage({
                  mailboxId: input.mailboxId,
                  snapshot,
                  source: "on_demand",
                });
              } catch (error) {
                if (!isGmailServiceError(error) || error.status !== 404) {
                  throw error;
                }
              }
            })
          );
        }
        return eligibleTargets;
      }
    );
    const result =
      targets.length > 0
        ? await dispatch(
            async () =>
              await setMailImportance({
                actorUserId: context.userId,
                important,
                mailboxId: input.mailboxId,
                targets,
              })
          )
        : { targets: [] };
    const byThread = new Map(
      result.targets.map((target) => [target.threadId, target])
    );
    return {
      ...result,
      targets: input.targets.map(
        ({ threadId }) =>
          byThread.get(threadId) ?? {
            code: "invalid_request",
            message: "This conversation has no available incoming messages.",
            status: "failed",
            threadId,
          }
      ),
    };
  }
  if (selectedMailbox.provider === "managed") {
    const { command } = input;
    const result = await dispatch(async () => {
      await supersedeBeforeWrite(targetedThreadIds);
      return await applyManagedMessageChanges({
        ...input,
        command,
        userId: context.userId,
      });
    });
    const appliedThreadIds = [
      ...new Set(
        input.targets.flatMap((target, index) =>
          result.targets[index]?.status === "applied" ? [target.threadId] : []
        )
      ),
    ];
    const outcome = {
      syncToken: result.revision === null ? undefined : String(result.revision),
      targets: result.targets,
      undoEffects:
        execution === undefined
          ? undefined
          : result.undoEffects.filter(
              ({ threadId }) => !snoozedThreads.has(threadId)
            ),
    };
    if (supersedesPlacement) {
      await finishSnoozes(outcome, appliedThreadIds);
    }
    await runMailMetadataFollowUp(async () => {
      const messageIds = [
        ...new Set(
          input.targets.flatMap((target, index) =>
            result.targets[index]?.status === "applied"
              ? (result.targets[index].appliedMessageIds ?? target.messageIds)
              : []
          )
        ),
      ];
      if (input.command.kind === "set-labels") {
        const labelFeedback = await recordLabelFeedback({
          addLabelIds: input.command.addIds,
          mailboxId: input.mailboxId,
          providerMessageIds: messageIds,
          removeLabelIds: input.command.removeIds,
          userId: context.userId,
        });
        await recordMetadataAction(
          { context, input, labelFeedback },
          {
            addLabelIds: input.command.addIds,
            removeLabelIds: input.command.removeIds,
          },
          messageIds
        );
      } else if (input.command.kind === "set-read") {
        await recordMetadataAction(
          { context, input },
          input.command.read ? "read" : "unread",
          messageIds
        );
      } else if (input.command.kind === "move" && messageIds.length > 0) {
        await recordMetadataAction(
          { context, input },
          `move:${input.command.destination}`,
          messageIds
        );
      }
    });
    return outcome;
  }

  return await callGmail(
    context,
    input.mailboxId,
    async (accessToken, signal) => {
      if (execution?.followUp !== undefined) {
        return await finishMailCommand(
          execution.followUp,
          execution,
          context,
          input.mailboxId,
          { accessToken, resume: true, signal }
        );
      }
      const requestedMessageIds = [
        ...new Set(input.targets.flatMap((target) => target.messageIds)),
      ];
      const [explicitAssociations, conversationAssociations] =
        await Promise.all([
          getGmailMessageThreadAssociations(
            accessToken,
            requestedMessageIds,
            signal
          ),
          getGmailConversationMessageAssociations(
            accessToken,
            input.targets.flatMap(({ conversationFolder, threadId }) =>
              conversationFolder === undefined ? [] : [threadId]
            ),
            signal
          ),
        ]);
      const associationByMessageId = new Map(
        [...explicitAssociations, ...conversationAssociations].map(
          (association) => [association.id, association]
        )
      );
      const associationsByThread = Map.groupBy(
        conversationAssociations,
        ({ threadId }) => threadId
      );
      const resolvedTargets = input.targets.map((target) => {
        if (target.conversationFolder === undefined) {
          return target;
        }
        return {
          ...target,
          messageIds: (associationsByThread.get(target.threadId) ?? [])
            .filter(
              (message) =>
                getMailConversationFolder(message) === target.conversationFolder
            )
            .map(({ id }) => id),
        };
      });
      const validTargets = resolvedTargets.filter(
        (target) =>
          target.messageIds.length > 0 &&
          target.messageIds.every(
            (messageId) =>
              associationByMessageId.get(messageId)?.threadId ===
              target.threadId
          )
      );
      const messageIds = [
        ...new Set(validTargets.flatMap((target) => target.messageIds)),
      ];
      const validThreadIds = validTargets.flatMap((target) =>
        target.messageIds.length > 0 ? [target.threadId] : []
      );
      const outcomes = new Map<string, "failed" | "uncertain" | "restoring">();
      const untrashed = new Set<string>();
      const validTargetSet = new Set(validTargets);
      const targetResults = () =>
        resolvedTargets.map((target): MailMutationResult["targets"][number] => {
          const appliedMessageIds: string[] = [];
          const failedMessageIds: string[] = [];
          const uncertainMessageIds: string[] = [];
          const untrashedMessageIds: string[] = [];
          for (const id of new Set(target.messageIds)) {
            const outcome = validTargetSet.has(target)
              ? outcomes.get(id)
              : "failed";
            if (outcome === "uncertain") {
              uncertainMessageIds.push(id);
            } else if (outcome === "failed" || outcome === "restoring") {
              failedMessageIds.push(id);
              if (outcome === "restoring" && untrashed.has(id)) {
                untrashedMessageIds.push(id);
              }
            } else {
              appliedMessageIds.push(id);
            }
          }
          return {
            ...(execution === undefined
              ? {}
              : { appliedMessageIds, failedMessageIds, uncertainMessageIds }),
            ...(untrashedMessageIds.length === 0
              ? {}
              : { untrashedMessageIds }),
            status:
              validTargetSet.has(target) &&
              failedMessageIds.length + uncertainMessageIds.length === 0
                ? "applied"
                : "failed",
            threadId: target.threadId,
          };
        });
      if (messageIds.length === 0) {
        return { targets: targetResults() };
      }
      const conversationIds = new Set(
        validTargets.flatMap(({ conversationFolder, messageIds: ids }) =>
          conversationFolder === undefined ? [] : ids
        )
      );
      const { command } = input;
      if (command.kind === "delete-permanently") {
        throw new ORPCError("BAD_REQUEST", {
          message: "Permanent bulk deletion is unavailable.",
        });
      }
      signal?.throwIfAborted();
      if (command.kind === "set-read") {
        await dispatch(
          async () =>
            await batchModifyMessages(
              accessToken,
              messageIds,
              command.read
                ? { removeLabelIds: ["UNREAD"] }
                : { addLabelIds: ["UNREAD"] },
              signal
            )
        );
        await runMailMetadataFollowUp(async () => {
          await refreshGmailCapturedMessageMetadata({
            accessToken,
            mailboxId: input.mailboxId,
            messageIds,
          });
          await recordMetadataAction(
            { accessToken, context, input },
            command.read ? "read" : "unread",
            messageIds
          );
        });
      } else if (command.kind === "set-labels") {
        const { addIds, removeIds } = command;
        await dispatch(async () => {
          await supersedeBeforeWrite(validThreadIds);
          await batchModifyMessages(
            accessToken,
            messageIds,
            { addLabelIds: addIds, removeLabelIds: removeIds },
            signal
          );
        });
        if (supersedesPlacement) {
          await finishSnoozes({ targets: targetResults() }, validThreadIds);
        }
        await runMailMetadataFollowUp(async () => {
          await refreshGmailCapturedMessageMetadata({
            accessToken,
            mailboxId: input.mailboxId,
            messageIds,
          });
          const memoryMessageIds = addIds.includes(MAILBOX_LABELS.spam)
            ? []
            : messageIds.filter(
                (id) =>
                  removeIds.includes(MAILBOX_LABELS.spam) ||
                  associationByMessageId
                    .get(id)
                    ?.labelIds?.includes(MAILBOX_LABELS.spam) !== true
              );
          const labelFeedback = await recordLabelFeedback({
            addLabelIds: addIds,
            mailboxId: input.mailboxId,
            providerMessageIds: memoryMessageIds,
            removeLabelIds: removeIds,
            userId: context.userId,
          });
          await recordMetadataAction(
            { accessToken, context, input, labelFeedback },
            { addLabelIds: addIds, removeLabelIds: removeIds },
            memoryMessageIds
          );
        });
      } else if (command.kind === "move") {
        const trashedLabels = new Map<string, string[]>();
        let failedMutation: PromiseRejectedResult | undefined;
        const restoring: Extract<
          MailCommandFollowUp,
          { kind: "restore-inbox" }
        >["messages"] = [];
        if (command.destination === "spam") {
          await dispatch(async () => {
            await supersedeBeforeWrite(validThreadIds);
            await batchModifyMessages(
              accessToken,
              messageIds,
              { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
              signal
            );
          });
        } else {
          const change = command.destination === "trash" ? "trash" : "untrash";
          const results = await dispatch(async () => {
            await supersedeBeforeWrite(validThreadIds);
            const settled: PromiseSettledResult<{ labelIds: string[] }>[] = [];
            for (let offset = 0; offset < messageIds.length; offset += 10) {
              settled.push(
                ...(await Promise.allSettled(
                  messageIds.slice(offset, offset + 10).map(async (id) => {
                    const labels =
                      associationByMessageId.get(id)?.labelIds ?? [];
                    if (
                      change === "untrash" &&
                      conversationIds.has(id) &&
                      !labels.includes("TRASH")
                    ) {
                      return { labelIds: labels };
                    }
                    return await mutateGmailMessage(
                      accessToken,
                      id,
                      change,
                      signal
                    );
                  })
                ))
              );
            }
            const [first] = settled;
            if (first?.status === "rejected") {
              const error: unknown = first.reason;
              if (
                isGmailServiceError(error) &&
                [401, 403, 429].includes(error.status) &&
                settled.every(
                  (result) =>
                    result.status === "rejected" &&
                    isGmailServiceError(result.reason) &&
                    result.reason.status === error.status
                )
              ) {
                throw error;
              }
            }
            return settled;
          });
          const changedMessageIds: string[] = [];
          for (const [index, id] of messageIds.entries()) {
            const result = results[index];
            if (result?.status === "fulfilled") {
              const { labelIds } = result.value;
              if (change === "trash") {
                trashedLabels.set(id, labelIds);
              }
              if (
                execution !== undefined &&
                command.destination === "inbox" &&
                labelIds.includes("TRASH")
              ) {
                outcomes.set(id, "failed");
                continue;
              }
              changedMessageIds.push(id);
              const inInbox =
                labelIds.includes("INBOX") && !labelIds.includes("SPAM");
              if (
                execution !== undefined &&
                command.destination === "inbox" &&
                !inInbox
              ) {
                restoring.push({ id, wasSpam: labelIds.includes("SPAM") });
                outcomes.set(id, "restoring");
                if (
                  associationByMessageId
                    .get(id)
                    ?.labelIds?.includes("TRASH") === true
                ) {
                  untrashed.add(id);
                }
              }
            } else if (result?.status === "rejected") {
              const error: unknown = result.reason;
              const rejected = isRejectedGmailWrite(error);
              outcomes.set(id, rejected ? "failed" : "uncertain");
              if (!rejected) {
                reportError(error, { operation: "mail-command-gmail-move" });
              }
              failedMutation ??= result;
            }
          }
          if (
            execution === undefined &&
            command.destination === "inbox" &&
            changedMessageIds.length > 0
          ) {
            try {
              await batchModifyMessages(
                accessToken,
                changedMessageIds,
                { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
                signal
              );
            } catch (error) {
              await refreshGmailCapturedMessageMetadata({
                accessToken,
                mailboxId: input.mailboxId,
                messageIds: changedMessageIds,
              });
              await recordMetadataAction(
                { accessToken, context, input },
                "untrash",
                changedMessageIds
              );
              throw error;
            }
          }
        }
        const undoEffects =
          execution === undefined
            ? undefined
            : messageIds.flatMap((id): MailPlacementUndoEffect[] => {
                const original = associationByMessageId.get(id);
                const status = outcomes.get(id);
                if (
                  original === undefined ||
                  snoozedThreads.has(original.threadId) ||
                  (status !== undefined && status !== "restoring")
                ) {
                  return [];
                }
                const before = getGmailUndoLabels(original.labelIds);
                const destinationLabels = {
                  inbox: ["INBOX"],
                  spam: [
                    "SPAM",
                    ...before.filter((label) => label === "TRASH"),
                  ],
                  trash: trashedLabels.get(id),
                };
                const after = getGmailUndoLabels(
                  destinationLabels[command.destination]
                );
                return before.join(",") === after.join(",") ||
                  (command.destination === "trash" && !after.includes("TRASH"))
                  ? []
                  : [
                      {
                        after,
                        before,
                        id,
                        kind: "gmail",
                        threadId: original.threadId,
                      },
                    ];
              });
        let result: MailCommandResult = {
          targets: targetResults(),
          undoEffects,
        };
        if (execution !== undefined && restoring.length > 0) {
          const work: MailCommandFollowUp = {
            kind: "restore-inbox",
            messages: restoring,
            result,
            snoozes,
            validTargetIndexes: resolvedTargets.flatMap((target, index) =>
              validTargetSet.has(target) ? [index] : []
            ),
          };
          await execution.saveFollowUp(work);
          result = await finishMailCommand(
            work,
            execution,
            context,
            input.mailboxId,
            { accessToken, signal }
          );
        } else {
          result.undoEffects = await confirmGmailUndoEffects({
            accessToken,
            effects: result.undoEffects,
            signal,
          });
          const appliedThreadIds = validTargets.flatMap((target) =>
            target.messageIds.some((id) => !outcomes.has(id))
              ? [target.threadId]
              : []
          );
          await finishSnoozes(result, appliedThreadIds);
        }
        const appliedMessageIds =
          execution === undefined
            ? messageIds.filter((id) => !outcomes.has(id))
            : [
                ...new Set(
                  result.targets.flatMap(
                    (target) => target.appliedMessageIds ?? []
                  )
                ),
              ];
        if (appliedMessageIds.length > 0) {
          await runMailMetadataFollowUp(async () => {
            await refreshGmailCapturedMessageMetadata({
              accessToken,
              mailboxId: input.mailboxId,
              messageIds: appliedMessageIds,
            });
            await recordMetadataAction(
              { accessToken, context, input },
              `move:${command.destination}`,
              appliedMessageIds
            );
          });
        }
        if (execution === undefined && failedMutation !== undefined) {
          throw failedMutation.reason;
        }
        return result;
      }
      return { targets: targetResults() };
    }
  );
};

export const mutationsMailOperations = {
  applyChanges: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["applyChanges"];
  }): Promise<MailMutationResult> => {
    if (input.requestId === undefined) {
      const selectedMailbox = await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return await applyMailChanges({ context, input, selectedMailbox });
    }
    const selectedMailbox = await authorizeMailPlacement(
      context,
      input.mailboxId
    );
    if (input.command.kind === "delete-permanently") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Permanent bulk deletion is unavailable.",
      });
    }
    return await executeMailCommandWithReceipt({
      actorUserId: context.userId,
      execute: async (execution) =>
        await applyMailChanges({
          context,
          execution,
          input,
          selectedMailbox,
        }),
      input,
      requestId: input.requestId,
      wake:
        selectedMailbox.provider === "gmail" &&
        serverEnv.QUIETER_GMAIL_EVENTS_ENABLED === true &&
        input.command.kind !== "set-placement" &&
        input.command.kind !== "set-importance"
          ? async () => {
              const publication = publishMailUpdate({
                mailboxId: input.mailboxId,
                type: "mailbox.changed",
              });
              if (context.scheduleBackgroundTask) {
                context.scheduleBackgroundTask(publication);
              } else {
                await publication;
              }
            }
          : undefined,
    });
  },
  markMessageAsRead: async (args: MessageMutationArgs) =>
    await mutateMessage(args, "read"),
  markMessageAsUnread: async (args: MessageMutationArgs) =>
    await mutateMessage(args, "unread"),
  markThreadAsRead: async (args: ThreadMutationArgs) =>
    await mutateThread(args, "read"),
  markThreadAsUnread: async (args: ThreadMutationArgs) =>
    await mutateThread(args, "unread"),
  moveMessageToTrash: async (args: MessageMutationArgs) =>
    await mutateMessage(args, "trash"),
  moveThreadToTrash: async (args: ThreadMutationArgs) =>
    await mutateThread(args, "trash"),
  untrashMessage: async (args: MessageMutationArgs) =>
    await mutateMessage(args, "untrash"),
  untrashThread: async (args: ThreadMutationArgs) =>
    await mutateThread(args, "untrash"),
  updateMessageLabels: async (args: {
    context: MailRequestContext;
    input: MailInputs["updateMessageLabels"];
  }) =>
    await mutateMessage(args, {
      addLabelIds: args.input.addLabelIds,
      removeLabelIds: args.input.removeLabelIds,
    }),
  updateThreadLabels: async (args: {
    context: MailRequestContext;
    input: MailInputs["updateThreadLabels"];
  }) =>
    await mutateThread(args, {
      addLabelIds: args.input.addLabelIds,
      removeLabelIds: args.input.removeLabelIds,
    }),
};

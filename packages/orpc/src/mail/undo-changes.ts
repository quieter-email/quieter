import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailCommandReceipt,
  mailbox,
  mailPlacementOperation,
  mailSnooze,
  managedMailMessage,
} from "@quieter/database/schema";
import type { MailPlacementUndoEffect } from "@quieter/database/schema";
import {
  batchModifyMessages,
  getGmailMessageThreadAssociations,
  mutateGmailMessage,
} from "@quieter/gmail";
import type { undoMailChangesInputSchema } from "@quieter/mail/undo";
import { reportError } from "@quieter/observability";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { z } from "zod";

import { callGmail } from "../gmail-request";
import type { MailRequestContext } from "../gmail-request";
import { refreshGmailCapturedMessageMetadata } from "../mail-capture";
import { publishMailboxChange } from "../mailbox-changes";
import { appendManagedMailboxContentChange } from "../managed-mail/changes";
import { MAIL_SNOOZE_LIVE_STATUSES } from "../snooze/state";
import {
  executeMailCommandWithReceipt,
  isRejectedGmailWrite,
} from "./command-receipt";
import { authorizeMailPlacement } from "./placement-access";
import { getGmailUndoLabels } from "./undo-evidence";

type GmailEffect = Extract<MailPlacementUndoEffect, { kind: "gmail" }>;
type ManagedEffect = Extract<MailPlacementUndoEffect, { kind: "managed" }>;

// Use the same mailbox lock as placement and Snooze. Managed messages are
// locked first, in id order, just as they are for forward placement writes.
const filterCurrentEffects = async <T extends MailPlacementUndoEffect>(
  tx: DatabaseTransaction,
  input: { effects: T[]; mailboxId: string; createdAt: Date }
) => {
  const { effects, mailboxId, createdAt } = input;
  const threadIds = [...new Set(effects.map(({ threadId }) => threadId))];
  await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.id, mailboxId))
    .for("update");
  const snoozes = await tx
    .select({ threadId: mailSnooze.threadId })
    .from(mailSnooze)
    .where(
      and(
        eq(mailSnooze.mailboxId, mailboxId),
        inArray(mailSnooze.threadId, threadIds),
        inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES)
      )
    );
  const placements = await tx
    .selectDistinctOn([mailPlacementOperation.threadId], {
      createdAt: mailPlacementOperation.createdAt,
      id: mailPlacementOperation.id,
      status: mailPlacementOperation.status,
      threadId: mailPlacementOperation.threadId,
    })
    .from(mailPlacementOperation)
    .where(
      and(
        eq(mailPlacementOperation.mailboxId, mailboxId),
        inArray(mailPlacementOperation.threadId, threadIds)
      )
    )
    .orderBy(
      asc(mailPlacementOperation.threadId),
      desc(mailPlacementOperation.sequence)
    );
  const placementByThread = new Map(
    placements.map((row) => [row.threadId, row])
  );
  const snoozedThreads = new Set(snoozes.map(({ threadId }) => threadId));
  return effects.filter(({ operationId, threadId }) => {
    if (snoozedThreads.has(threadId)) {
      return false;
    }
    const placement = placementByThread.get(threadId);
    if (operationId !== undefined) {
      return placement?.id === operationId && placement.status === "applied";
    }
    return placement === undefined || placement.createdAt <= createdAt;
  });
};

const restoreManagedMessages = async (input: {
  createdAt: Date;
  effects: ManagedEffect[];
  mailboxId: string;
}) => {
  const { effects, mailboxId } = input;
  const outcome = await db.transaction(async (tx) => {
    const messages = await tx
      .select({
        id: managedMailMessage.id,
        mailboxState: managedMailMessage.mailboxState,
        threadId: managedMailMessage.threadId,
        updatedAt: managedMailMessage.updatedAt,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, mailboxId),
          inArray(
            managedMailMessage.id,
            effects.map(({ id }) => id)
          )
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    const current = new Map(messages.map((message) => [message.id, message]));
    const eligible = await filterCurrentEffects(tx, input);
    const restored = eligible.filter(({ after, id, threadId, updatedAt }) => {
      const message = current.get(id);
      return (
        message?.threadId === threadId &&
        message.mailboxState === after &&
        message.updatedAt.toISOString() === updatedAt
      );
    });
    const now = new Date();
    for (const [mailboxState, group] of Map.groupBy(
      restored,
      ({ before }) => before
    )) {
      await tx
        .update(managedMailMessage)
        .set({ mailboxState, updatedAt: now })
        .where(
          and(
            eq(managedMailMessage.mailboxId, mailboxId),
            inArray(
              managedMailMessage.id,
              group.map(({ id }) => id)
            )
          )
        );
    }
    const committed =
      restored.length === 0
        ? null
        : await appendManagedMailboxContentChange(tx, {
            changes: restored.map(({ id, threadId }) => ({
              kind: "message.labels",
              messageId: id,
              threadId,
            })),
            mailboxId,
          });
    return { committed, restored };
  });
  await publishMailboxChange(outcome.committed);
  return outcome.restored;
};

const restoreGmailMessages = async (input: {
  context: MailRequestContext;
  createdAt: Date;
  effects: GmailEffect[];
  mailboxId: string;
}) => {
  const { context, mailboxId } = input;
  return await callGmail(context, mailboxId, async (accessToken, signal) => {
    const attempted = new Set<string>();
    const restored = await db.transaction(async (tx) => {
      const eligible = await filterCurrentEffects(tx, input);
      const associations = await getGmailMessageThreadAssociations(
        accessToken,
        eligible.map(({ id }) => id),
        signal
      );
      const current = new Map(
        associations.map((message) => [message.id, message])
      );
      const applicable = eligible.filter(
        ({ after, historyId, id, threadId }) => {
          const message = current.get(id);
          return (
            message?.threadId === threadId &&
            historyId !== undefined &&
            message.historyId === historyId &&
            getGmailUndoLabels(message.labelIds).join(",") === after.join(",")
          );
        }
      );
      const completed: GmailEffect[] = [];
      const nonTrashLabelEdits = new Map<
        string,
        {
          addLabelIds: string[];
          removeLabelIds: string[];
          effects: GmailEffect[];
        }
      >();
      const enqueueLabelEdits = (
        effect: GmailEffect,
        currentLabels: GmailEffect["after"]
      ) => {
        const addLabelIds = effect.before.filter(
          (label) => label !== "TRASH" && !currentLabels.includes(label)
        );
        const removeLabelIds = currentLabels.filter(
          (label) => label !== "TRASH" && !effect.before.includes(label)
        );
        if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
          completed.push(effect);
          return;
        }
        const key = JSON.stringify([addLabelIds, removeLabelIds]);
        const group = nonTrashLabelEdits.get(key) ?? {
          addLabelIds,
          effects: [],
          removeLabelIds,
        };
        group.effects.push(effect);
        nonTrashLabelEdits.set(key, group);
      };
      for (let offset = 0; offset < applicable.length; offset += 10) {
        await Promise.all(
          applicable.slice(offset, offset + 10).map(async (effect) => {
            const wasTrashed = effect.before.includes("TRASH");
            if (wasTrashed === effect.after.includes("TRASH")) {
              enqueueLabelEdits(effect, effect.after);
              return;
            }
            try {
              attempted.add(effect.id);
              const result = await mutateGmailMessage(
                accessToken,
                effect.id,
                wasTrashed ? "trash" : "untrash",
                signal
              );
              if (result.labelIds.includes("TRASH") === wasTrashed) {
                enqueueLabelEdits(effect, getGmailUndoLabels(result.labelIds));
              }
            } catch (error) {
              if (!isRejectedGmailWrite(error)) {
                reportError(error, { operation: "undo-gmail-trash" });
              }
            }
          })
        );
      }
      for (const {
        addLabelIds,
        effects: group,
        removeLabelIds,
      } of nonTrashLabelEdits.values()) {
        const ids = group.map(({ id }) => id);
        for (const id of ids) {
          attempted.add(id);
        }
        try {
          await batchModifyMessages(
            accessToken,
            ids,
            { addLabelIds, removeLabelIds },
            signal
          );
          completed.push(...group);
        } catch (error) {
          if (!isRejectedGmailWrite(error)) {
            reportError(error, { operation: "undo-gmail-placement" });
          }
        }
      }
      return completed;
    });
    await refreshGmailCapturedMessageMetadata({
      accessToken,
      mailboxId,
      messageIds: [...attempted],
    }).catch((error: unknown) => {
      reportError(error, { operation: "undo-gmail-refresh" });
    });
    return restored;
  });
};

export const undoMailChanges = async ({
  context,
  input,
}: {
  context: MailRequestContext;
  input: z.infer<typeof undoMailChangesInputSchema>;
}) => {
  const { mailboxId, requestId } = input;
  const { provider } = await authorizeMailPlacement(context, mailboxId);
  const [original] = await db
    .select({
      createdAt: mailCommandReceipt.createdAt,
      result: mailCommandReceipt.result,
    })
    .from(mailCommandReceipt)
    .where(
      and(
        eq(mailCommandReceipt.actorUserId, context.userId),
        eq(mailCommandReceipt.mailboxId, mailboxId),
        eq(mailCommandReceipt.requestId, requestId)
      )
    );
  const undo = original?.result?.undo;
  const effects = [
    ...new Map(
      original?.result?.undoEffects?.map((effect) => [effect.id, effect])
    ).values(),
  ];
  if (!undo || !original?.createdAt || effects.length === 0) {
    throw new ORPCError("NOT_FOUND", {
      message: "This action is no longer available to undo.",
    });
  }
  const { createdAt } = original;
  const outcome = await executeMailCommandWithReceipt({
    actorUserId: context.userId,
    execute: async ({ dispatch }) => {
      if (Date.now() >= Date.parse(undo.expiresAt)) {
        throw new ORPCError("CONFLICT", {
          message: "The time to undo this action has passed.",
        });
      }
      const restored: MailPlacementUndoEffect[] = await dispatch(async () =>
        provider === "managed"
          ? await restoreManagedMessages({
              createdAt,
              effects: effects.filter((effect) => effect.kind === "managed"),
              mailboxId,
            })
          : await restoreGmailMessages({
              context,
              createdAt,
              effects: effects.filter((effect) => effect.kind === "gmail"),
              mailboxId,
            })
      );
      return {
        targets: [
          ...Map.groupBy(restored.values(), ({ threadId }) => threadId),
        ].map(([threadId, messages]) => ({
          appliedMessageIds: messages.map(({ id }) => id),
          status: "applied",
          threadId,
        })),
      };
    },
    input: { command: { kind: "undo" }, mailboxId, targets: [] },
    requestId: `undo:${requestId}`,
  });
  if (outcome.receipt?.status !== "completed") {
    throw new ORPCError("CONFLICT", {
      message:
        "Undo is still being confirmed. Refresh to see the current state.",
    });
  }
  const restored = outcome.targets.reduce(
    (count, target) => count + (target.appliedMessageIds?.length ?? 0),
    0
  );
  return { restored, skipped: effects.length - restored };
};

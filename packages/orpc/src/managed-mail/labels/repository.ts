import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import {
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
} from "@quieter/database/schema";
import { and, asc, eq, inArray, ne } from "drizzle-orm";

export const assertManagedLabelsBelongToMailbox = async (
  mailboxId: string,
  labelIds: readonly string[],
  database: DatabaseExecutor = db
) => {
  const uniqueLabelIds = [...new Set(labelIds)];
  if (uniqueLabelIds.length === 0) {
    return [];
  }

  const labels = await database
    .select()
    .from(managedMailLabel)
    .where(
      and(
        eq(managedMailLabel.mailboxId, mailboxId),
        inArray(managedMailLabel.id, uniqueLabelIds)
      )
    )
    .for("share");
  if (labels.length !== uniqueLabelIds.length) {
    throw new ORPCError("BAD_REQUEST", {
      message: "One or more labels are unavailable.",
    });
  }
  return labels;
};

export const updateManagedMessageLabelAssignments = async (input: {
  addLabelIds?: string[];
  mailboxId: string;
  messageIds: string[];
  removeLabelIds?: string[];
  source: "ai_auto_label" | "backfill" | "inherited" | "manual" | "rule";
  ruleId?: string;
  userId?: string;
  database: DatabaseTransaction;
}) => {
  const addLabelIds =
    input.addLabelIds === undefined ? [] : [...new Set(input.addLabelIds)];
  const removeLabelIds =
    input.removeLabelIds === undefined
      ? []
      : [...new Set(input.removeLabelIds)];
  const { database } = input;
  if (
    input.messageIds.length > 0 &&
    (addLabelIds.length > 0 || removeLabelIds.length > 0)
  ) {
    await database
      .select({ id: managedMailMessage.id })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          inArray(managedMailMessage.id, input.messageIds)
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
  }
  await assertManagedLabelsBelongToMailbox(
    input.mailboxId,
    [...addLabelIds, ...removeLabelIds],
    database
  );

  const changedMessageIds = new Set<string>();
  const createdAt = new Date();
  if (removeLabelIds.length > 0 && input.messageIds.length > 0) {
    const removed = await database
      .delete(managedMailMessageLabel)
      .where(
        and(
          eq(managedMailMessageLabel.mailboxId, input.mailboxId),
          inArray(managedMailMessageLabel.messageId, input.messageIds),
          inArray(managedMailMessageLabel.labelId, removeLabelIds)
        )
      )
      .returning({ messageId: managedMailMessageLabel.messageId });
    for (const { messageId } of removed) {
      changedMessageIds.add(messageId);
    }
  }

  if (addLabelIds.length > 0 && input.messageIds.length > 0) {
    const added = await database
      .insert(managedMailMessageLabel)
      .values(
        input.messageIds.flatMap((messageId) =>
          addLabelIds.map((labelId) => ({
            assignedByUserId: input.userId ?? null,
            createdAt,
            id: randomUUID(),
            labelId,
            mailboxId: input.mailboxId,
            messageId,
            ruleId: input.ruleId ?? null,
            source: input.source,
          }))
        )
      )
      .onConflictDoNothing({
        target: [
          managedMailMessageLabel.messageId,
          managedMailMessageLabel.labelId,
        ],
      })
      .returning({ messageId: managedMailMessageLabel.messageId });
    for (const { messageId } of added) {
      changedMessageIds.add(messageId);
    }
  }

  if (changedMessageIds.size > 0) {
    await database
      .update(managedMailMessage)
      .set({ updatedAt: new Date() })
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          ne(managedMailMessage.mailboxState, "draft"),
          inArray(managedMailMessage.id, [...changedMessageIds])
        )
      );
  }

  const assignments =
    input.messageIds.length > 0
      ? await database
          .select({
            labelId: managedMailMessageLabel.labelId,
            messageId: managedMailMessageLabel.messageId,
          })
          .from(managedMailMessageLabel)
          .where(inArray(managedMailMessageLabel.messageId, input.messageIds))
      : [];
  const labelIdsByMessageId = new Map<string, string[]>();
  for (const assignment of assignments) {
    const labelIds = labelIdsByMessageId.get(assignment.messageId) ?? [];
    labelIds.push(assignment.labelId);
    labelIdsByMessageId.set(assignment.messageId, labelIds);
  }

  return {
    assignments: input.messageIds.map((messageId) => ({
      id: messageId,
      labelIds: labelIdsByMessageId.get(messageId) ?? [],
    })),
    changedMessageIds,
  };
};

export const inheritManagedThreadLabels = async (input: {
  createdAt: Date;
  database: DatabaseTransaction;
  mailboxId: string;
  messageId: string;
  threadId: string;
}) => {
  const assignments = await input.database
    .selectDistinct({ labelId: managedMailMessageLabel.labelId })
    .from(managedMailMessageLabel)
    .innerJoin(
      managedMailMessage,
      eq(managedMailMessage.id, managedMailMessageLabel.messageId)
    )
    .innerJoin(
      managedMailLabel,
      eq(managedMailLabel.id, managedMailMessageLabel.labelId)
    )
    .where(
      and(
        eq(managedMailLabel.mailboxId, input.mailboxId),
        eq(managedMailMessageLabel.mailboxId, input.mailboxId),
        eq(managedMailMessage.mailboxId, input.mailboxId),
        eq(managedMailMessage.threadId, input.threadId),
        ne(managedMailMessage.id, input.messageId)
      )
    );
  if (assignments.length === 0) {
    return;
  }

  await input.database
    .insert(managedMailMessageLabel)
    .values(
      assignments.map(({ labelId }) => ({
        assignedByUserId: null,
        createdAt: input.createdAt,
        id: randomUUID(),
        labelId,
        mailboxId: input.mailboxId,
        messageId: input.messageId,
        ruleId: null,
        source: "inherited" as const,
      }))
    )
    .onConflictDoNothing({
      target: [
        managedMailMessageLabel.messageId,
        managedMailMessageLabel.labelId,
      ],
    });
};

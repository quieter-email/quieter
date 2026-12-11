import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
} from "@quieter/database/schema";
import type { ManagedMailMailboxState } from "@quieter/database/schema";
import type { AutoLabelSettings } from "@quieter/mail/auto-label";
import { mailboxLabelColorSchema } from "@quieter/mail/mailbox-organization";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import { and, asc, countDistinct, eq, inArray, ne } from "drizzle-orm";

import {
  lockMailboxLabelOrganization,
  pruneMailboxLabelOrganization,
} from "../../mail/label-organization-repository";
import { supersedeLockedMailPlacement } from "../../mail/placement-supersession";
import { publishMailboxChange } from "../../mailbox-changes";
import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { appendManagedMailboxContentChange } from "../changes";
import {
  getManagedMessageLabelIds,
  patchManagedMessageState,
} from "../messages/service";
import { throwMailboxOrganizationNameConflict } from "../organization/name-conflict";
import { normalizeManagedOrganizationName } from "../organization/normalize-name";
import { updateManagedLabelReferences } from "./references";
import { updateManagedMessageLabelAssignments } from "./repository";

const toMailboxLabel = (
  record: typeof managedMailLabel.$inferSelect
): MailboxLabel => ({
  autoLabel: record.autoLabel,
  color: mailboxLabelColorSchema.parse(record.color),
  description: record.description,
  id: record.id,
  inclusionCriteria: null,
  name: record.name,
  position: record.position,
  provider: "managed",
  type: "user",
  visible: record.visible,
});

const MANAGED_SYSTEM_LABEL_IDS = new Set<string>(Object.values(MAILBOX_LABELS));

const getCustomLabelIds = (labelIds: string[] | undefined) =>
  labelIds?.filter((labelId) => !MANAGED_SYSTEM_LABEL_IDS.has(labelId));

const getMailboxStateFromLabelChanges = (input: {
  addLabelIds?: string[];
  removeLabelIds?: string[];
}): ManagedMailMailboxState | null => {
  const addLabelIds =
    input.addLabelIds === undefined
      ? new Set<string>()
      : new Set(input.addLabelIds);
  const removeLabelIds =
    input.removeLabelIds === undefined
      ? new Set<string>()
      : new Set(input.removeLabelIds);

  if (addLabelIds.has(MAILBOX_LABELS.trash)) {
    return "trash";
  }
  if (addLabelIds.has(MAILBOX_LABELS.spam)) {
    return "spam";
  }
  if (
    addLabelIds.has(MAILBOX_LABELS.inbox) ||
    addLabelIds.has(MAILBOX_LABELS.sent) ||
    removeLabelIds.has(MAILBOX_LABELS.trash) ||
    removeLabelIds.has(MAILBOX_LABELS.spam)
  ) {
    return "active";
  }

  return null;
};

export const listManagedLabels = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox(input);
  const labels = await db
    .select()
    .from(managedMailLabel)
    .where(eq(managedMailLabel.mailboxId, input.mailboxId))
    .orderBy(asc(managedMailLabel.position), asc(managedMailLabel.name));
  return labels.map(toMailboxLabel);
};

export const listManagedLabelCounts = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox(input);
  return await db
    .select({
      count: countDistinct(managedMailMessage.threadId),
      labelId: managedMailMessageLabel.labelId,
    })
    .from(managedMailMessageLabel)
    .innerJoin(
      managedMailMessage,
      eq(managedMailMessage.id, managedMailMessageLabel.messageId)
    )
    .where(eq(managedMailMessageLabel.mailboxId, input.mailboxId))
    .groupBy(managedMailMessageLabel.labelId);
};

export const createManagedLabel = async (input: {
  autoLabel?: AutoLabelSettings | null;
  color: string;
  description?: string | null;
  mailboxId: string;
  name: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const name = input.name.replaceAll(/\s+/gu, " ").trim();
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const [record] = await tx
      .insert(managedMailLabel)
      .values({
        autoLabel: input.autoLabel,
        color: mailboxLabelColorSchema.parse(input.color),
        createdAt: now,
        createdByUserId: input.userId,
        description: input.description ? input.description.trim() : null,
        id: randomUUID(),
        mailboxId: input.mailboxId,
        name,
        normalizedName: normalizeManagedOrganizationName(name),
        updatedAt: now,
        updatedByUserId: input.userId,
      })
      .returning()
      .catch(throwMailboxOrganizationNameConflict);
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: [{ kind: "mailbox.reconcile" }],
      mailboxId: input.mailboxId,
    });
    return { committed, record };
  });
  await publishMailboxChange(result.committed);
  return toMailboxLabel(result.record);
};

export const updateManagedLabel = async (input: {
  autoLabel?: AutoLabelSettings | null;
  color?: string;
  description?: string | null;
  labelId: string;
  mailboxId: string;
  name?: string;
  position?: number;
  userId: string;
  visible?: boolean;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const result = await db.transaction(async (tx) => {
    const [label] = await tx
      .select()
      .from(managedMailLabel)
      .where(
        and(
          eq(managedMailLabel.id, input.labelId),
          eq(managedMailLabel.mailboxId, input.mailboxId)
        )
      )
      .for("update");
    if (label === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Label not found." });
    }
    const name = input.name?.replaceAll(/\s+/gu, " ").trim();
    const descriptionUpdate =
      input.description === undefined
        ? {}
        : {
            description: input.description ? input.description.trim() : null,
          };
    const [record] = await tx
      .update(managedMailLabel)
      .set({
        ...(input.color === undefined
          ? {}
          : { color: mailboxLabelColorSchema.parse(input.color) }),
        ...descriptionUpdate,
        ...(input.autoLabel === undefined
          ? {}
          : { autoLabel: input.autoLabel }),
        ...(name
          ? { name, normalizedName: normalizeManagedOrganizationName(name) }
          : {}),
        ...(input.position === undefined ? {} : { position: input.position }),
        ...(input.visible === undefined ? {} : { visible: input.visible }),
        updatedAt: new Date(),
        updatedByUserId: input.userId,
      })
      .where(
        and(
          eq(managedMailLabel.id, input.labelId),
          eq(managedMailLabel.mailboxId, input.mailboxId)
        )
      )
      .returning()
      .catch(throwMailboxOrganizationNameConflict);
    if (record === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Label not found." });
    }
    if (name && name !== label.name) {
      await updateManagedLabelReferences(tx, label, false);
    }
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: [{ kind: "mailbox.reconcile" }],
      mailboxId: input.mailboxId,
    });
    return { committed, record };
  });
  await publishMailboxChange(result.committed);
  return toMailboxLabel(result.record);
};

export const reorderManagedLabels = async (input: {
  labelIds: string[];
  mailboxId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const now = new Date();
  const committed = await db.transaction(async (tx) => {
    const labels =
      input.labelIds.length > 0
        ? await tx
            .select({ id: managedMailLabel.id })
            .from(managedMailLabel)
            .where(
              and(
                eq(managedMailLabel.mailboxId, input.mailboxId),
                inArray(managedMailLabel.id, input.labelIds)
              )
            )
            .orderBy(asc(managedMailLabel.id))
            .for("update")
        : [];
    if (labels.length !== new Set(input.labelIds).size) {
      throw new ORPCError("BAD_REQUEST", {
        message: "One or more labels are unavailable.",
      });
    }
    for (const [position, labelId] of input.labelIds.entries()) {
      await tx
        .update(managedMailLabel)
        .set({ position, updatedAt: now, updatedByUserId: input.userId })
        .where(
          and(
            eq(managedMailLabel.id, labelId),
            eq(managedMailLabel.mailboxId, input.mailboxId)
          )
        );
    }
    return labels.length === 0
      ? null
      : await appendManagedMailboxContentChange(tx, {
          changes: [{ kind: "mailbox.reconcile" }],
          mailboxId: input.mailboxId,
        });
  });
  await publishMailboxChange(committed);
  return { labelIds: input.labelIds };
};

export const deleteManagedLabel = async (input: {
  labelId: string;
  mailboxId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const committed = await db.transaction(async (tx) => {
    await lockMailboxLabelOrganization(tx, input.mailboxId);
    const mailboxScope = eq(managedMailLabel.mailboxId, input.mailboxId);
    const [label] = await tx
      .select()
      .from(managedMailLabel)
      .where(and(eq(managedMailLabel.id, input.labelId), mailboxScope))
      .for("update");
    if (label === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Label not found." });
    }
    await updateManagedLabelReferences(tx, label, true);
    await tx
      .delete(managedMailLabel)
      .where(and(eq(managedMailLabel.id, label.id), mailboxScope));
    const remaining = await tx
      .select({ id: managedMailLabel.id })
      .from(managedMailLabel)
      .where(mailboxScope);
    const remainingIds = new Set(remaining.map(({ id }) => id));
    await pruneMailboxLabelOrganization(tx, input.mailboxId, (id) =>
      remainingIds.has(id)
    );
    return await appendManagedMailboxContentChange(tx, {
      changes: [{ kind: "mailbox.reconcile" }],
      mailboxId: input.mailboxId,
    });
  });
  await publishMailboxChange(committed);
  return { id: input.labelId };
};

export const updateManagedThreadLabels = async (input: {
  addLabelIds?: string[];
  mailboxId: string;
  removeLabelIds?: string[];
  threadId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager", "responder"],
    userId: input.userId,
  });
  const mailboxState = getMailboxStateFromLabelChanges(input);
  const addLabelIds = getCustomLabelIds(input.addLabelIds);
  const removeLabelIds = getCustomLabelIds(input.removeLabelIds);
  const hasCustomChanges =
    (addLabelIds?.length ?? 0) > 0 || (removeLabelIds?.length ?? 0) > 0;
  const {
    committed: change,
    messages,
    updated,
  } = await db.transaction(async (tx) => {
    const lockedMessages = await tx
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          mailboxState && !hasCustomChanges
            ? ne(managedMailMessage.mailboxState, "draft")
            : undefined,
          eq(managedMailMessage.threadId, input.threadId)
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    if (lockedMessages.length === 0) {
      throw new ORPCError("NOT_FOUND", {
        message: "Message thread not found.",
      });
    }
    const moveIds = lockedMessages
      .filter((message) => message.mailboxState !== "draft")
      .map((message) => message.id);
    if (mailboxState && moveIds.length > 0) {
      await patchManagedMessageState(tx, {
        mailboxId: input.mailboxId,
        messageIds: moveIds,
        now: new Date(),
        patch: { mailboxState },
        userId: input.userId,
      });
      await supersedeLockedMailPlacement(tx, {
        mailboxId: input.mailboxId,
        provider: "managed",
        snoozeScope: "thread",
        threadIds: [input.threadId],
      });
    }
    const { assignments } = await updateManagedMessageLabelAssignments({
      ...input,
      addLabelIds,
      database: tx,
      messageIds: lockedMessages.map((message) => message.id),
      removeLabelIds,
      source: "manual",
    });
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: lockedMessages.map(({ id }) => ({
        kind: "message.labels",
        messageId: id,
        threadId: input.threadId,
      })),
      mailboxId: input.mailboxId,
    });
    return { committed, messages: lockedMessages, updated: assignments };
  });
  await publishMailboxChange(change);
  const messagesById = new Map(
    messages.map((message) => [message.id, message])
  );
  return {
    messages: updated.map((message) => {
      const record = messagesById.get(message.id);
      if (!record) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Message metadata is missing.",
        });
      }
      return {
        ...message,
        isUnread: !record.isRead,
        labelIds: getManagedMessageLabelIds(
          mailboxState && record.mailboxState !== "draft"
            ? { ...record, mailboxState }
            : record,
          message.labelIds
        ),
      };
    }),
    threadId: input.threadId,
  };
};

export const updateSingleManagedMessageLabels = async (input: {
  addLabelIds?: string[];
  mailboxId: string;
  messageId: string;
  removeLabelIds?: string[];
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager", "responder"],
    userId: input.userId,
  });
  const mailboxState = getMailboxStateFromLabelChanges(input);
  const {
    committed: change,
    message,
    updated,
  } = await db.transaction(async (tx) => {
    const [lockedMessage] = await tx
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          mailboxState
            ? ne(managedMailMessage.mailboxState, "draft")
            : undefined,
          eq(managedMailMessage.id, input.messageId)
        )
      )
      .limit(1)
      .for("update");
    if (lockedMessage === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Message not found." });
    }
    if (mailboxState) {
      await patchManagedMessageState(tx, {
        mailboxId: input.mailboxId,
        messageIds: [lockedMessage.id],
        now: new Date(),
        patch: { mailboxState },
        userId: input.userId,
      });
      await supersedeLockedMailPlacement(tx, {
        mailboxId: input.mailboxId,
        messageIds: [lockedMessage.id],
        provider: "managed",
        snoozeScope:
          mailboxState === "active"
            ? "thread"
            : { hiddenMessageIds: [lockedMessage.id] },
        threadIds: [lockedMessage.threadId],
      });
    }
    const {
      assignments: [assignment],
    } = await updateManagedMessageLabelAssignments({
      ...input,
      addLabelIds: getCustomLabelIds(input.addLabelIds),
      database: tx,
      messageIds: [lockedMessage.id],
      removeLabelIds: getCustomLabelIds(input.removeLabelIds),
      source: "manual",
    });
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: [
        {
          kind: "message.labels",
          messageId: lockedMessage.id,
          threadId: lockedMessage.threadId,
        },
      ],
      mailboxId: input.mailboxId,
    });
    return { committed, message: lockedMessage, updated: assignment };
  });
  await publishMailboxChange(change);
  return {
    ...updated,
    isUnread: !message.isRead,
    labelIds: getManagedMessageLabelIds(
      { ...message, mailboxState: mailboxState ?? message.mailboxState },
      updated.labelIds
    ),
  };
};

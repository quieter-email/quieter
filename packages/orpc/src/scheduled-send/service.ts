import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  gmailComposeOperation,
  managedMailMessage,
  organizationMailSendIdempotency,
  scheduledMailSend,
  scheduledMailSendAbandonment,
} from "@quieter/database/schema";
import type {
  createScheduledSendSchema,
  rescheduleSendSchema,
  scheduledSendChangeSchema,
} from "@quieter/mail/scheduled-send";
import type { ScheduledSendScope } from "@quieter/mail/scheduled-send-ticket";
import { reportError } from "@quieter/observability";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";

import { assertRateLimit, lockCount } from "../abuse-protection";
import { publishMailUpdate } from "../mail-updates";
import { composeMailOperations } from "../mail/compose";
import { withMailComposeLock } from "../mail/compose-lock";
import {
  assertDeferredMailDeliveryEnabled,
  isDeferredMailDeliveryEnabled,
} from "../mail/delivery-policy";
import { queriesMailOperations } from "../mail/queries";
import { assertSnippetFieldsResolved } from "../mail/snippet-fields";
import {
  resolveComposeSenderAddress,
  resolveOptionalDraftSender,
} from "../mailbox/sender";
import { assertAccessibleMailbox } from "../mailbox/service";
import { readRawMailObject } from "../managed-mail/messages/raw-object";
import { storeRawMailObject } from "../managed-mail/messages/raw-object-lifecycle";
import { hashRequest } from "../request-hash";
import {
  assertCanHoldAnotherSend,
  assertScheduledSendAttemptActive,
  withScheduledSendAttemptLock,
} from "./attempts";
import {
  captureScheduledSendPayload,
  restoreScheduledSendPayload,
  scheduledSendPayloadSchema,
} from "./payload";
import { resolveComposeSourceDraftId } from "./reservation";
import { assertRoomForHeldSend } from "./storage";
import { requestScheduledSendWake } from "./wake";

type ScheduledSend = typeof scheduledMailSend.$inferSelect;
type SendOperationScope = {
  mailboxId: string;
  userId: string;
  sendOperationId: string;
};
const LEASE_MS = 2 * 60_000;
const RECONCILE_MS = 5 * 60_000;
/** A send that still cannot start after a day needs its author. */
const MAX_RETRY_MS = 24 * 60 * 60_000;
const UNDO_SEND_WINDOW_MS = 5000;

export const validateScheduledSendTime = (
  sendAt: string,
  followUpAt?: string,
  now = new Date()
) => {
  const due = new Date(sendAt);
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 5);
  if (
    !Number.isFinite(due.getTime()) ||
    due.getTime() < now.getTime() + 60_000 ||
    due > latest
  ) {
    throw new ORPCError("BAD_REQUEST", {
      data: { scheduledTimeInvalid: true },
      message:
        "Choose a time at least a minute from now and within five years.",
    });
  }
  if (followUpAt !== undefined && new Date(followUpAt) <= due) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Choose a follow-up reminder after the scheduled send time, or remove it.",
    });
  }
  return due;
};

const toSummary = (row: ScheduledSend) => ({
  canUndo:
    row.deliveryKind === "undo" &&
    (row.status === "preparing" ||
      (row.status === "scheduled" &&
        (row.sendAt.getTime() > Date.now() || row.errorMessage !== null))),
  deliveryKind: row.deliveryKind,
  errorMessage: row.errorMessage,
  id: row.id,
  mailboxId: row.mailboxId,
  restoredDraftId: row.restoredDraftId,
  sendAt: row.sendAt.toISOString(),
  sendOperationId: row.sendOperationId,
  status: row.status,
  subject: row.subject,
  timeZone: row.timeZone,
  to: row.to,
});

const heldStatus = {
  cancelled: "canceled",
  failed: "failed",
  preparing: "preparing",
  scheduled: "held",
  sending: "dispatching",
  sent: "accepted",
  uncertain: "uncertain",
} as const;

const toHeldSummary = (row: ReturnType<typeof toSummary>) => {
  let remainingMs = 0;
  if (row.canUndo) {
    remainingMs =
      row.status === "preparing"
        ? UNDO_SEND_WINDOW_MS
        : Math.max(0, Date.parse(row.sendAt) - Date.now());
  }
  return {
    canUndo: row.canUndo,
    draftId: row.restoredDraftId,
    errorMessage: row.errorMessage,
    id: row.id,
    mailboxId: row.mailboxId,
    remainingMs,
    sendOperationId: row.sendOperationId,
    status:
      row.status === "scheduled" && !row.canUndo
        ? ("dispatching" as const)
        : heldStatus[row.status],
    undoUntil: row.status === "preparing" ? null : row.sendAt,
  };
};

const assertCanSchedule = async (scope: {
  userId: string;
  mailboxId: string;
}) => {
  const selected = await assertAccessibleMailbox(scope);
  if (!selected.capabilities.canSend) {
    throw new ORPCError("FORBIDDEN", {
      message: "You do not have permission to send from this mailbox.",
    });
  }
  return selected;
};

const getScopedSend = async (scope: ScheduledSendScope) => {
  const [row] = await db
    .select()
    .from(scheduledMailSend)
    .where(
      and(
        eq(scheduledMailSend.id, scope.id),
        eq(scheduledMailSend.mailboxId, scope.mailboxId),
        eq(scheduledMailSend.userId, scope.userId)
      )
    )
    .limit(1);
  return row ?? null;
};

const readPayload = async (row: ScheduledSend) => {
  if (row.payloadRetiredAt !== null) {
    throw new ORPCError("CONFLICT", {
      message: "This scheduled message is already complete.",
    });
  }
  const raw = await readRawMailObject({ ...row, s3Bucket: null, s3Key: null });
  const value: unknown = JSON.parse(new TextDecoder().decode(raw));
  return scheduledSendPayloadSchema.parse(value);
};

/** Every read loads the whole message with its files. */
const assertCanReadPayload = async (userId: string) => {
  await assertRateLimit({
    key: `scheduled-send-read:${userId}`,
    limit: 5000,
    message: "You opened many scheduled messages today. Try again tomorrow.",
    windowMs: 86_400_000,
  });
};

const notifyMailbox = async ({
  mailboxId,
  userId,
}: Pick<ScheduledSend, "mailboxId" | "userId">) => {
  await publishMailUpdate(
    { mailboxId, type: "mailbox.changed" },
    { recipientUserIds: [userId] }
  );
};

/**
 * After a failure, `leaseUntil` without a token is the time of the next try. An
 * earlier `nextWakeAt` alone would wake the send at once, again and again. A
 * person can still cancel or restore it meanwhile.
 */
const claimSend = async (row: ScheduledSend) => {
  const token = crypto.randomUUID();
  const now = new Date();
  const [claimed] = await db
    .update(scheduledMailSend)
    .set({
      leaseToken: token,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
      nextWakeAt: new Date(now.getTime() + LEASE_MS),
      updatedAt: now,
    })
    .where(
      and(
        eq(scheduledMailSend.id, row.id),
        eq(scheduledMailSend.status, row.status),
        eq(scheduledMailSend.sendAt, row.sendAt),
        row.deliveryKind === "undo" && row.status === "scheduled"
          ? sql`${scheduledMailSend.sendAt} <= clock_timestamp()`
          : undefined,
        or(
          isNull(scheduledMailSend.leaseToken),
          isNull(scheduledMailSend.leaseUntil),
          sql`${scheduledMailSend.leaseUntil} <= clock_timestamp()`
        )
      )
    )
    .returning();
  return claimed === undefined ? null : { row: claimed, token };
};

const finishPreparation = async (row: ScheduledSend) => {
  const claimed = await claimSend(row);
  if (claimed === null) {
    return await getScopedSend(row);
  }
  try {
    await assertCanSchedule(row);
    const payload = await readPayload(row);
    if (payload.draftId) {
      const [stillClaimed] = await db
        .select({ id: scheduledMailSend.id })
        .from(scheduledMailSend)
        .where(
          and(
            eq(scheduledMailSend.id, row.id),
            eq(scheduledMailSend.status, "preparing"),
            eq(scheduledMailSend.leaseToken, claimed.token)
          )
        )
        .limit(1);
      if (stillClaimed === undefined) {
        return await getScopedSend(row);
      }
      await composeMailOperations.deleteDraft({
        context: { userId: row.userId },
        input: {
          baseRevision: payload.baseRevision,
          draftId: payload.draftId,
          mailboxId: row.mailboxId,
        },
        requireExistingDraft: true,
      });
    }
    const [prepared] = await db
      .update(scheduledMailSend)
      .set(
        row.deliveryKind === "undo"
          ? {
              draftRemovedAt: new Date(),
              errorMessage: null,
              leaseToken: null,
              leaseUntil: null,
              nextWakeAt: sql`date_trunc('milliseconds', clock_timestamp()) + (${UNDO_SEND_WINDOW_MS} * interval '1 millisecond')`,
              sendAt: sql`date_trunc('milliseconds', clock_timestamp()) + (${UNDO_SEND_WINDOW_MS} * interval '1 millisecond')`,
              status: "scheduled",
              updatedAt: new Date(),
            }
          : {
              draftRemovedAt: new Date(),
              errorMessage: null,
              leaseToken: null,
              leaseUntil: null,
              nextWakeAt: new Date(
                Math.min(row.sendAt.getTime(), Date.now() + 60_000)
              ),
              sendAt: row.sendAt,
              status: "scheduled",
              updatedAt: new Date(),
            }
      )
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.status, "preparing"),
          eq(scheduledMailSend.leaseToken, claimed.token)
        )
      )
      .returning();
    await notifyMailbox(row);
    return prepared ?? (await getScopedSend(row));
  } catch (error) {
    const expected =
      error instanceof ORPCError && error.status >= 400 && error.status < 500;
    const fallbackMessage =
      row.deliveryKind === "undo"
        ? "Sending could not finish. Your message is saved."
        : "Scheduling could not finish. Your message is saved.";
    const retryAt = expected ? null : new Date(Date.now() + 60_000);
    await db
      .update(scheduledMailSend)
      .set({
        errorMessage: expected ? error.message : fallbackMessage,
        leaseToken: null,
        leaseUntil: retryAt,
        nextWakeAt: retryAt,
        status: expected ? "failed" : "preparing",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.leaseToken, claimed.token)
        )
      );
    if (!expected) {
      reportError(error, { operation: "scheduled-send-prepare" });
    }
    await notifyMailbox(row);
    return await getScopedSend(row);
  }
};

const createScheduledSendWithinLock = async (
  input: z.infer<typeof createScheduledSendSchema> & {
    userId: string;
    deliveryKind: ScheduledSend["deliveryKind"];
  }
) => {
  const selectedMailbox = await assertCanSchedule(input);
  const sendOperationId =
    input.message.sendOperationId ?? input.message.localId;
  const [existing] = await db
    .select()
    .from(scheduledMailSend)
    .where(
      and(
        eq(scheduledMailSend.mailboxId, input.mailboxId),
        eq(scheduledMailSend.userId, input.userId),
        eq(scheduledMailSend.sendOperationId, sendOperationId)
      )
    )
    .limit(1);
  const attempt = {
    mailboxId: input.mailboxId,
    sendOperationId,
    userId: input.userId,
  };
  const requestedAddress = input.message.senderAddress?.trim().toLowerCase();
  const senderAddress =
    requestedAddress === selectedMailbox.emailAddress.toLowerCase()
      ? undefined
      : requestedAddress || undefined;
  if (existing === undefined) {
    await resolveComposeSenderAddress({
      mailbox: selectedMailbox,
      mode: "send",
      senderAddress: requestedAddress,
    });
    await assertScheduledSendAttemptActive(attempt, db, input.deliveryKind);
    await assertSnippetFieldsResolved({
      context: { userId: input.userId },
      mailboxId: input.mailboxId,
      message: input.message,
    });
  }
  const payload = await captureScheduledSendPayload(
    { ...input.message, senderAddress },
    input.deliveryKind
  );
  const requestHash = hashRequest({
    attachments: payload.attachments.map(
      ({ content, contentId, isInline, mimeType, name }) => ({
        content,
        contentId,
        isInline,
        mimeType,
        name,
      })
    ),
    bodyHtml: payload.bodyHtml,
    bodyText: payload.bodyText,
    draftAnchor: payload.draftAnchor,
    followUpReminder: payload.followUpReminder,
    headers: payload.headers,
    inlineImages: payload.inlineImages.map(
      ({ content, contentId, isInline, mimeType, name }) => ({
        content,
        contentId,
        isInline,
        mimeType,
        name,
      })
    ),
    recipients: payload.recipients,
    replyContext: payload.replyContext,
    senderAddress: payload.senderAddress,
    senderName: payload.senderName,
    snippetSource: payload.snippetSource,
    subject: payload.subject,
  });
  if (existing !== undefined) {
    if (
      existing.requestHash !== requestHash ||
      existing.deliveryKind !== input.deliveryKind
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          input.deliveryKind === "undo"
            ? "This message already has a pending send. Open Sent to check it."
            : "This message already has a schedule. Open Sent to change it.",
      });
    }
    const current =
      existing.status === "preparing"
        ? await finishPreparation(existing)
        : existing;
    if (current === null) {
      throw new ORPCError("NOT_FOUND", {
        message: "Scheduled message not found.",
      });
    }
    if (current.status !== "failed" && current.payloadRetiredAt === null) {
      await requestScheduledSendWake(current);
    }
    return toSummary(current);
  }
  const delivery = await composeMailOperations.getComposeSendStatus({
    context: { userId: input.userId },
    input: { mailboxId: input.mailboxId, sendOperationId },
  });
  if (delivery.status !== "rejected") {
    throw new ORPCError("CONFLICT", {
      message:
        input.deliveryKind === "undo"
          ? "This message already has a send attempt. Check Sent before sending it again."
          : "This message already has a send attempt. Check Sent before scheduling it.",
    });
  }
  const sendAt =
    input.deliveryKind === "undo"
      ? new Date(Date.now() + UNDO_SEND_WINDOW_MS)
      : validateScheduledSendTime(
          input.sendAt,
          payload.followUpReminder?.dueAt
        );
  if (input.message.draftId) {
    const source = await queriesMailOperations.getDraft({
      context: { userId: input.userId },
      input: { draftId: input.message.draftId, mailboxId: input.mailboxId },
    });
    const priorSend =
      selectedMailbox.provider === "managed"
        ? await db
            .select({ id: organizationMailSendIdempotency.id })
            .from(organizationMailSendIdempotency)
            .where(
              and(
                eq(
                  organizationMailSendIdempotency.organizationId,
                  selectedMailbox.organizationId ?? ""
                ),
                sql`${organizationMailSendIdempotency.snapshot}->>'mailboxId' = ${input.mailboxId}`,
                sql`${organizationMailSendIdempotency.snapshot}->>'draftId' = ${source.messageId ?? ""}`,
                sql`${organizationMailSendIdempotency.snapshot}->>'draftUpdatedAt' = ${source.baseRevision ?? ""}`,
                inArray(organizationMailSendIdempotency.status, [
                  "submitting",
                  "unknown",
                  "accepted",
                  "completed",
                ])
              )
            )
            .limit(1)
        : await db
            .select({ id: gmailComposeOperation.id })
            .from(gmailComposeOperation)
            .where(
              and(
                eq(gmailComposeOperation.mailboxId, input.mailboxId),
                eq(gmailComposeOperation.draftId, input.message.draftId),
                eq(gmailComposeOperation.kind, "send"),
                inArray(gmailComposeOperation.status, [
                  "submitting",
                  "unknown",
                  "accepted",
                ])
              )
            )
            .limit(1);
    if (priorSend.length > 0) {
      throw new ORPCError("CONFLICT", {
        message:
          input.deliveryKind === "undo"
            ? "This draft already has a send attempt. Check Sent before sending it again."
            : "This draft already has a send attempt. Check Sent before scheduling it.",
      });
    }
  }
  if (selectedMailbox.provider === "managed" && !input.message.draftId) {
    const [savedAlias] = await db
      .select({ id: managedMailMessage.id })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          eq(
            managedMailMessage.providerMessageId,
            `draft:${input.message.localId}`
          ),
          eq(managedMailMessage.mailboxState, "draft")
        )
      )
      .limit(1);
    if (savedAlias !== undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          input.deliveryKind === "undo"
            ? "This draft changed elsewhere. Reopen it before sending."
            : "This draft changed elsewhere. Reopen it before scheduling.",
      });
    }
  }
  const content = new TextEncoder().encode(JSON.stringify(payload));
  await assertCanHoldAnotherSend(input, db);
  // A cancelled message frees its place at once, but its files stay for a day.
  await assertRateLimit({
    key: `scheduled-send:${input.userId}`,
    limit: 200,
    message: "You sent or scheduled many messages. Try again in an hour.",
    windowMs: 3_600_000,
  });
  await assertRateLimit({
    cost: Math.ceil(content.byteLength / 1_000_000),
    key: `scheduled-send-size:${input.userId}`,
    limit: 5000,
    message: "You sent many large attachments today. Try again tomorrow.",
    windowMs: 86_400_000,
  });
  if (
    selectedMailbox.provider === "managed" &&
    selectedMailbox.organizationId !== null
  ) {
    await assertRoomForHeldSend({
      bytes: content.byteLength,
      deliveryKind: input.deliveryKind,
      organizationId: selectedMailbox.organizationId,
      userId: input.userId,
    });
  }
  const id = crypto.randomUUID();
  const rawObject = await storeRawMailObject(content);
  const sourceDraftId = await resolveComposeSourceDraftId({
    ...input.message,
    mailboxId: input.mailboxId,
    provider: selectedMailbox.provider,
  });
  const inserted = await withScheduledSendAttemptLock(
    attempt,
    async (database) => {
      await assertScheduledSendAttemptActive(
        attempt,
        database,
        input.deliveryKind
      );
      await lockCount(database, "scheduled-send", input.userId);
      await assertCanHoldAnotherSend(input, database);
      const [created] = await database
        .insert(scheduledMailSend)
        .values({
          createdAt: new Date(),
          deliveryKind: input.deliveryKind,
          id,
          mailboxId: input.mailboxId,
          nextWakeAt: new Date(Date.now() + 60_000),
          rawObjectBucket: rawObject.bucket,
          rawObjectKey: rawObject.key,
          rawObjectProvider: rawObject.provider,
          replySourceMessageId:
            (payload.draftAnchor?.seededBy === "reply" ||
              payload.draftAnchor?.seededBy === "reply-all") &&
            payload.draftAnchor.sourceThreadId.trim() !== "" &&
            (!payload.replyContext ||
              payload.replyContext.threadId ===
                payload.draftAnchor.sourceThreadId)
              ? payload.draftAnchor.sourceMessageId.trim() || null
              : null,
          requestHash,
          sendAt,
          sendOperationId,
          sourceDraftId,
          sourceLocalId: input.message.localId,
          status: "preparing",
          subject: payload.subject,
          timeZone: input.timeZone,
          // Only shown in lists. The stored message has every recipient.
          to: payload.recipients.to.slice(0, 2000),
          updatedAt: new Date(),
          userId: input.userId,
        })
        .onConflictDoNothing()
        .returning();
      return created;
    }
  );
  if (inserted === undefined) {
    const [concurrent] = await db
      .select()
      .from(scheduledMailSend)
      .where(
        and(
          eq(scheduledMailSend.mailboxId, input.mailboxId),
          eq(scheduledMailSend.userId, input.userId),
          eq(scheduledMailSend.sendOperationId, sendOperationId)
        )
      )
      .limit(1);
    if (concurrent === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          input.deliveryKind === "undo"
            ? "This draft already has a pending send. Open Sent to check it."
            : "This draft already has a scheduled send. Open Sent to change it.",
      });
    }
    if (
      concurrent.requestHash !== requestHash ||
      concurrent.deliveryKind !== input.deliveryKind
    ) {
      throw new ORPCError("CONFLICT", {
        message: "This message already has a different send attempt.",
      });
    }
    return toSummary(concurrent);
  }
  const current = await finishPreparation(inserted);
  if (current === null) {
    throw new ORPCError("NOT_FOUND", {
      message: "Scheduled message not found.",
    });
  }
  if (current.status !== "failed" && current.payloadRetiredAt === null) {
    await requestScheduledSendWake(current);
  }
  return toSummary(current);
};

const createMailDelivery = async (
  input: z.infer<typeof createScheduledSendSchema> & {
    userId: string;
    deliveryKind: ScheduledSend["deliveryKind"];
  }
) => {
  const selectedMailbox = await assertCanSchedule(input);
  const sourceDraftId = await resolveComposeSourceDraftId({
    ...input.message,
    mailboxId: input.mailboxId,
    provider: selectedMailbox.provider,
  });
  if (
    selectedMailbox.provider === "gmail" &&
    sourceDraftId !== null &&
    !input.message.draftId
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        input.deliveryKind === "undo"
          ? "This draft changed elsewhere. Reopen it before sending."
          : "This draft changed elsewhere. Reopen it before scheduling.",
    });
  }
  try {
    return await withMailComposeLock(
      input.mailboxId,
      `source:${sourceDraftId ?? input.message.localId}`,
      async () => await createScheduledSendWithinLock(input)
    );
  } catch (error) {
    if (
      error instanceof ORPCError &&
      error.status >= 400 &&
      error.status < 500
    ) {
      throw error;
    }
    reportError(error, { operation: "scheduled-send-create" });
    const data: unknown = error instanceof ORPCError ? error.data : undefined;
    if (
      typeof data === "object" &&
      data !== null &&
      "sendNotStarted" in data &&
      data.sendNotStarted === true
    ) {
      throw error;
    }
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      data: { deliveryUncertain: true },
      message:
        input.deliveryKind === "undo"
          ? "Delivery could not be confirmed. Check Sent or Scheduled before sending again."
          : "The scheduling result could not be confirmed. Check Scheduled before sending again.",
    });
  }
};

export const createScheduledSend = async (
  input: z.infer<typeof createScheduledSendSchema> & { userId: string }
) => {
  await assertCanSchedule(input);
  assertDeferredMailDeliveryEnabled("scheduled-send", { sendNotStarted: true });
  return await createMailDelivery({ ...input, deliveryKind: "scheduled" });
};

export const createHeldSend = async (
  input: Pick<
    z.infer<typeof createScheduledSendSchema>,
    "mailboxId" | "message"
  > & {
    userId: string;
  }
) => {
  await assertCanSchedule(input);
  assertDeferredMailDeliveryEnabled("undo-send", { sendNotStarted: true });
  return toHeldSummary(
    await createMailDelivery({
      ...input,
      deliveryKind: "undo",
      sendAt: new Date(Date.now() + UNDO_SEND_WINDOW_MS).toISOString(),
      timeZone: "UTC",
    })
  );
};

const scheduledSendsFilter = (scope: { mailboxId: string; userId: string }) =>
  and(
    eq(scheduledMailSend.mailboxId, scope.mailboxId),
    eq(scheduledMailSend.userId, scope.userId),
    inArray(scheduledMailSend.status, [
      "preparing",
      "scheduled",
      "sending",
      "failed",
      "uncertain",
      "cancelled",
    ]),
    isNull(scheduledMailSend.payloadRetiredAt)
  );

export const listScheduledSends = async (scope: {
  mailboxId: string;
  userId: string;
}) => {
  await assertAccessibleMailbox(scope);
  if (!isDeferredMailDeliveryEnabled()) {
    return [];
  }
  const rows = await db
    .select()
    .from(scheduledMailSend)
    .where(scheduledSendsFilter(scope))
    .orderBy(asc(scheduledMailSend.sendAt), asc(scheduledMailSend.id));
  return rows.map((row) => ({
    ...toSummary(row),
    replySourceMessageId: row.replySourceMessageId,
  }));
};

export const countScheduledSends = async (scope: {
  mailboxId: string;
  userId: string;
}) => {
  await assertAccessibleMailbox(scope);
  if (!isDeferredMailDeliveryEnabled()) {
    return 0;
  }
  const rows = await db
    .select({ id: scheduledMailSend.id })
    .from(scheduledMailSend)
    .where(scheduledSendsFilter(scope))
    .limit(100);
  return rows.length;
};

export const getScheduledSendSummary = async (
  scope: ScheduledSendScope,
  rescheduleAt?: string
) => {
  await assertAccessibleMailbox(scope);
  assertDeferredMailDeliveryEnabled("scheduled-send");
  const row = await getScopedSend(scope);
  if (row === null || row.deliveryKind !== "scheduled") {
    throw new ORPCError("NOT_FOUND", {
      message: "This scheduled message is no longer available.",
    });
  }
  await assertCanReadPayload(scope.userId);
  const { recipients, followUpReminder } = await readPayload(row);
  if (rescheduleAt !== undefined) {
    validateScheduledSendTime(rescheduleAt, followUpReminder?.dueAt);
  }
  return {
    id: row.id,
    recipients,
    sendAt: row.sendAt.toISOString(),
    status: row.status,
    subject: row.subject,
    timeZone: row.timeZone,
    updatedAt: row.updatedAt.toISOString(),
  };
};

export const getScheduledSendPreview = async (scope: ScheduledSendScope) => {
  await assertAccessibleMailbox(scope);
  assertDeferredMailDeliveryEnabled("scheduled-send");
  const row = await getScopedSend(scope);
  if (row === null || row.payloadRetiredAt !== null) {
    throw new ORPCError("NOT_FOUND", {
      message: "This scheduled message is no longer available.",
    });
  }
  await assertCanReadPayload(scope.userId);
  const payload = await readPayload(row);
  return {
    attachments: [...payload.attachments, ...payload.inlineImages].map(
      ({ name, size }) => ({ name, size })
    ),
    bodyText: payload.bodyText,
    recipients: payload.recipients,
  };
};

const findScheduledSendByOperation = async (
  scope: SendOperationScope,
  database: DatabaseExecutor = db
) => {
  const [row] = await database
    .select()
    .from(scheduledMailSend)
    .where(
      and(
        eq(scheduledMailSend.mailboxId, scope.mailboxId),
        eq(scheduledMailSend.userId, scope.userId),
        eq(scheduledMailSend.sendOperationId, scope.sendOperationId)
      )
    )
    .limit(1);
  return row;
};

export const getScheduledSendByOperation = async (
  scope: SendOperationScope
) => {
  await assertAccessibleMailbox(scope);
  if (!isDeferredMailDeliveryEnabled()) {
    return null;
  }
  const row = await findScheduledSendByOperation(scope);
  return row === undefined ? null : toSummary(row);
};

export const recoverScheduledSendAttempt = async (
  scope: SendOperationScope
) => {
  await assertCanSchedule(scope);
  assertDeferredMailDeliveryEnabled("scheduled-send");
  return await withScheduledSendAttemptLock(scope, async (database) => {
    const scheduled = await findScheduledSendByOperation(scope, database);
    if (scheduled !== undefined) {
      return { scheduled: toSummary(scheduled), status: "scheduled" as const };
    }
    await database
      .insert(scheduledMailSendAbandonment)
      .values({ ...scope, createdAt: new Date() })
      .onConflictDoNothing();
    return { status: "abandoned" as const };
  });
};

export const getHeldSend = async (scope: {
  mailboxId: string;
  userId: string;
  sendOperationId: string;
}) => {
  const row = await getScheduledSendByOperation(scope);
  if (row !== null && row.deliveryKind !== "undo") {
    throw new ORPCError("CONFLICT", {
      message: "This operation belongs to a scheduled message.",
    });
  }
  return row === null ? null : toHeldSummary(row);
};

export const rescheduleSend = async (
  input: z.infer<typeof rescheduleSendSchema> & { userId: string }
) => {
  await assertCanSchedule(input);
  assertDeferredMailDeliveryEnabled("scheduled-send");
  const row = await getScopedSend(input);
  if (row === null || row.deliveryKind !== "scheduled") {
    throw new ORPCError("NOT_FOUND", {
      message: "Scheduled message not found.",
    });
  }
  const payload = await readPayload(row);
  const sendAt = validateScheduledSendTime(
    input.sendAt,
    payload.followUpReminder?.dueAt
  );
  const [updated] = await db
    .update(scheduledMailSend)
    .set({
      errorMessage: null,
      leaseToken: null,
      leaseUntil: null,
      nextWakeAt: new Date(Math.min(sendAt.getTime(), Date.now() + 60_000)),
      sendAt,
      status: row.draftRemovedAt === null ? "preparing" : "scheduled",
      timeZone: input.timeZone,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(scheduledMailSend.id, row.id),
        input.expectedUpdatedAt === undefined
          ? undefined
          : eq(scheduledMailSend.updatedAt, new Date(input.expectedUpdatedAt)),
        inArray(scheduledMailSend.status, ["scheduled", "failed"]),
        or(
          isNull(scheduledMailSend.leaseToken),
          isNull(scheduledMailSend.leaseUntil),
          sql`${scheduledMailSend.leaseUntil} <= clock_timestamp()`
        )
      )
    )
    .returning();
  if (updated === undefined) {
    throw new ORPCError("CONFLICT", {
      message:
        "This scheduled message changed or started sending. Check its current status before rescheduling.",
    });
  }
  await requestScheduledSendWake(updated);
  return toSummary(updated);
};

const restoreCancelledSend = async (row: ScheduledSend) => {
  if (row.payloadRetiredAt !== null) {
    return row;
  }
  const claimed = await claimSend(row);
  if (claimed === null) {
    throw new ORPCError("CONFLICT", {
      message: "This message is returning to Drafts. Try again shortly.",
    });
  }
  try {
    const payload = await readPayload(row);
    const draft = restoreScheduledSendPayload(payload, {
      localId: `${row.id}:restore`,
      sendOperationId: row.id,
    });
    if (draft.senderAddress) {
      const mailbox = await assertCanSchedule(row);
      draft.senderAddress = await resolveOptionalDraftSender(
        mailbox,
        draft.senderAddress
      );
    }
    const restored = await composeMailOperations.saveDraft({
      context: { userId: row.userId },
      input: {
        draft: { ...draft, snippetSource: payload.snippetSource },
        mailboxId: row.mailboxId,
      },
      isRestoredSend: true,
    });
    const restoredDraftId = restored.draftId;
    if (
      row.draftRemovedAt === null &&
      payload.draftId &&
      payload.baseRevision &&
      restoredDraftId !== payload.draftId
    ) {
      try {
        await composeMailOperations.deleteDraft({
          context: { userId: row.userId },
          input: {
            baseRevision: payload.baseRevision,
            draftId: payload.draftId,
            mailboxId: row.mailboxId,
          },
          requireExistingDraft: false,
        });
      } catch {
        // Best-effort cleanup of the superseded source draft; leave any concurrently edited draft untouched.
      }
    }
    const [completed] = await db
      .update(scheduledMailSend)
      .set({
        errorMessage: null,
        leaseToken: null,
        leaseUntil: null,
        nextWakeAt: null,
        payloadRetiredAt: new Date(),
        restoredDraftId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.leaseToken, claimed.token)
        )
      )
      .returning();
    await notifyMailbox(row);
    return completed ?? (await getScopedSend(row));
  } catch (error) {
    const retryAt = new Date(Date.now() + 60_000);
    await db
      .update(scheduledMailSend)
      .set({
        errorMessage:
          "Sending is canceled. Your message is saved here until it can return to Drafts.",
        leaseToken: null,
        leaseUntil: retryAt,
        nextWakeAt: retryAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.leaseToken, claimed.token)
        )
      );
    throw error;
  }
};

export const cancelScheduledSend = async (
  scope: z.infer<typeof scheduledSendChangeSchema> & { userId: string }
) => {
  const { organizationId } = await assertCanSchedule(scope);
  assertDeferredMailDeliveryEnabled("scheduled-send");
  const row = await getScopedSend(scope);
  if (row === null) {
    throw new ORPCError("NOT_FOUND", {
      message: "Scheduled message not found.",
    });
  }
  if (row.status === "cancelled" && scope.expectedUpdatedAt === undefined) {
    const restored = await restoreCancelledSend(row);
    return {
      ...toSummary(restored ?? row),
      draftId: restored?.restoredDraftId ?? row.restoredDraftId,
    };
  }
  const cancellation = await db.transaction(async (database) => {
    const [locked] = await database
      .select()
      .from(scheduledMailSend)
      .where(
        and(
          eq(scheduledMailSend.id, scope.id),
          eq(scheduledMailSend.mailboxId, scope.mailboxId),
          eq(scheduledMailSend.userId, scope.userId)
        )
      )
      .for("update");
    if (
      scope.expectedUpdatedAt !== undefined &&
      scope.expectedUpdatedAt !== locked?.updatedAt.toISOString()
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "This scheduled message changed. Check its current status before canceling.",
      });
    }
    if (locked?.status === "cancelled") {
      return locked;
    }
    const [updated] = await database
      .update(scheduledMailSend)
      .set({
        errorMessage: null,
        leaseToken: null,
        leaseUntil: null,
        nextWakeAt: new Date(Date.now() + 60_000),
        status: "cancelled",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          inArray(scheduledMailSend.status, [
            "preparing",
            "scheduled",
            "failed",
          ]),
          row.deliveryKind === "undo"
            ? or(
                eq(scheduledMailSend.status, "preparing"),
                eq(scheduledMailSend.status, "failed"),
                and(
                  eq(scheduledMailSend.status, "scheduled"),
                  isNotNull(scheduledMailSend.errorMessage)
                ),
                sql`${scheduledMailSend.sendAt} > clock_timestamp()`
              )
            : undefined
          // A running attempt loses its lease here, so it can no longer submit.
        )
      )
      .returning();
    if (updated !== undefined && organizationId !== null) {
      // An attempt that never reached the provider still holds credits.
      await database
        .update(organizationMailSendIdempotency)
        .set({
          rawObjectBucket: null,
          rawObjectKey: null,
          rawObjectProvider: null,
          status: "rejected",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizationMailSendIdempotency.organizationId, organizationId),
            eq(
              organizationMailSendIdempotency.idempotencyKey,
              `compose:${row.mailboxId}:${row.sendOperationId}`
            ),
            eq(organizationMailSendIdempotency.status, "prepared")
          )
        );
    }
    return updated;
  });
  if (cancellation === undefined) {
    throw new ORPCError("CONFLICT", {
      message:
        row.deliveryKind === "undo"
          ? "Too late to undo. This message is already sending."
          : "This message has started sending and can no longer be canceled. Check Sent for its delivery status.",
    });
  }
  const restored = await restoreCancelledSend(cancellation);
  return {
    ...toSummary(restored ?? cancellation),
    draftId: restored?.restoredDraftId ?? null,
  };
};

export const undoHeldSend = async (scope: SendOperationScope) => {
  await assertCanSchedule(scope);
  assertDeferredMailDeliveryEnabled("undo-send");
  let scheduled: Pick<ScheduledSend, "deliveryKind" | "id"> | undefined =
    await findScheduledSendByOperation(scope);
  if (scheduled === undefined) {
    // Receipt lookup can use the same database pool as the attempt transaction.
    const direct = await composeMailOperations.getComposeSendStatus({
      context: { userId: scope.userId },
      input: {
        mailboxId: scope.mailboxId,
        sendOperationId: scope.sendOperationId,
      },
    });
    if (direct.status !== "rejected") {
      throw new ORPCError("CONFLICT", {
        message:
          direct.status === "sent"
            ? "Too late to undo. This message has already been sent."
            : "Too late to undo. This message is already sending.",
      });
    }
    const recovered = await recoverScheduledSendAttempt(scope);
    if (recovered.status === "abandoned") {
      return { draftId: null, status: "abandoned" as const };
    }
    ({ scheduled } = recovered);
  }
  if (scheduled.deliveryKind !== "undo") {
    throw new ORPCError("CONFLICT", {
      message: "This operation belongs to a scheduled message.",
    });
  }
  const cancelled = await cancelScheduledSend({
    id: scheduled.id,
    mailboxId: scope.mailboxId,
    userId: scope.userId,
  });
  return { draftId: cancelled.draftId, status: "canceled" as const };
};

export const dispatchScheduledSend = async (
  scope: ScheduledSendScope
): Promise<{ nextWakeAt: number | null }> => {
  assertDeferredMailDeliveryEnabled("scheduled-send");
  let row = await getScopedSend(scope);
  if (row === null || row.status === "sent" || row.payloadRetiredAt !== null) {
    return { nextWakeAt: null };
  }
  if (row.leaseUntil !== null && row.leaseUntil.getTime() > Date.now()) {
    return { nextWakeAt: row.leaseUntil.getTime() };
  }
  if (row.status === "preparing") {
    row = await finishPreparation(row);
    if (row === null) {
      return { nextWakeAt: null };
    }
    if (row.status === "preparing") {
      return { nextWakeAt: row.nextWakeAt?.getTime() ?? Date.now() + 60_000 };
    }
  }
  if (row.status === "cancelled") {
    await restoreCancelledSend(row);
    return { nextWakeAt: null };
  }
  if (row.status === "failed") {
    return { nextWakeAt: null };
  }
  if (row.status === "scheduled" && row.sendAt.getTime() > Date.now()) {
    await db
      .update(scheduledMailSend)
      .set({ nextWakeAt: row.sendAt })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.status, "scheduled"),
          eq(scheduledMailSend.sendAt, row.sendAt)
        )
      );
    return { nextWakeAt: row.sendAt.getTime() };
  }
  const claimed = await claimSend(row);
  if (claimed === null) {
    const current = await getScopedSend(scope);
    if (
      current === null ||
      current.status === "sent" ||
      current.status === "failed" ||
      current.payloadRetiredAt !== null
    ) {
      return { nextWakeAt: null };
    }
    const targetWakeAt =
      current.status === "scheduled"
        ? Math.max(current.sendAt.getTime(), current.nextWakeAt?.getTime() ?? 0)
        : (current.nextWakeAt?.getTime() ?? null);
    return {
      nextWakeAt:
        targetWakeAt === null
          ? null
          : Math.max(targetWakeAt, Date.now() + 1000),
    };
  }
  const wasSubmitted = row.status === "sending" || row.status === "uncertain";
  const { token } = claimed;
  let submissionStarted = wasSubmitted;
  try {
    await assertCanSchedule(scope);
    if (wasSubmitted) {
      const receipt = await composeMailOperations.getComposeSendStatus({
        context: { userId: row.userId },
        input: {
          mailboxId: row.mailboxId,
          sendOperationId: row.sendOperationId,
        },
      });
      if (receipt.status === "sent") {
        await db
          .update(scheduledMailSend)
          .set({
            errorMessage: null,
            leaseToken: null,
            leaseUntil: null,
            nextWakeAt: null,
            payloadRetiredAt: new Date(),
            sentAt: new Date(),
            sentMessageId:
              row.deliveryKind === "scheduled" ? (receipt.id ?? null) : null,
            status: "sent",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(scheduledMailSend.id, row.id),
              eq(scheduledMailSend.leaseToken, token)
            )
          );
        await notifyMailbox(row);
        return { nextWakeAt: null };
      }
      if (
        receipt.status === "rejected" &&
        receipt.definitiveRejection === true
      ) {
        await db
          .update(scheduledMailSend)
          .set({
            errorMessage:
              "Sending did not complete. Return this message to Drafts to review it and try again.",
            leaseToken: null,
            leaseUntil: null,
            nextWakeAt: null,
            status: "failed",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(scheduledMailSend.id, row.id),
              eq(scheduledMailSend.leaseToken, token)
            )
          );
        await notifyMailbox(row);
        return { nextWakeAt: null };
      }
      if (receipt.status === "pending" || row.status === "uncertain") {
        const nextWakeAt = Date.now() + RECONCILE_MS;
        await db
          .update(scheduledMailSend)
          .set({
            errorMessage:
              "Delivery is being confirmed. Check Sent before sending again.",
            leaseToken: null,
            leaseUntil: null,
            nextWakeAt: new Date(nextWakeAt),
            status: "uncertain",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(scheduledMailSend.id, row.id),
              eq(scheduledMailSend.leaseToken, token)
            )
          );
        return { nextWakeAt };
      }
    }
    const payload = await readPayload(row);
    const message = restoreScheduledSendPayload(payload, {
      localId: `scheduled:${row.id}`,
      sendOperationId: row.sendOperationId,
    });
    const [sending] = await db
      .update(scheduledMailSend)
      .set({
        status: "sending",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.status, row.status),
          eq(scheduledMailSend.leaseToken, token)
        )
      )
      .returning();
    if (sending === undefined) {
      return { nextWakeAt: Date.now() + LEASE_MS };
    }
    submissionStarted = true;
    const sent = await composeMailOperations.sendMessage({
      context: { userId: row.userId },
      input: { mailboxId: row.mailboxId, message },
      scheduledSendId: row.id,
    });
    await db
      .update(scheduledMailSend)
      .set({
        errorMessage: null,
        leaseToken: null,
        leaseUntil: null,
        nextWakeAt: null,
        payloadRetiredAt: new Date(),
        sentAt: new Date(),
        sentMessageId: row.deliveryKind === "scheduled" ? sent.id : null,
        status: "sent",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.leaseToken, token)
        )
      );
    await notifyMailbox(row);
    return { nextWakeAt: null };
  } catch (error) {
    const errorData: unknown =
      error instanceof ORPCError ? error.data : undefined;
    const expected =
      error instanceof ORPCError && error.status >= 400 && error.status < 500;
    const rejected =
      typeof errorData === "object" &&
      errorData !== null &&
      "sendRejected" in errorData &&
      errorData.sendRejected === true;
    const deliveryUncertain =
      typeof errorData === "object" &&
      errorData !== null &&
      "deliveryUncertain" in errorData &&
      errorData.deliveryUncertain === true;
    const sendNotStarted =
      typeof errorData === "object" &&
      errorData !== null &&
      "sendNotStarted" in errorData &&
      errorData.sendNotStarted === true;
    const uncertain =
      wasSubmitted ||
      (submissionStarted &&
        !sendNotStarted &&
        !rejected &&
        (!expected || deliveryUncertain));
    const retryableAdmission =
      typeof errorData === "object" &&
      errorData !== null &&
      "retryableSendAdmission" in errorData &&
      errorData.retryableSendAdmission === true;
    const retry =
      !wasSubmitted &&
      (!submissionStarted || sendNotStarted) &&
      (!expected || retryableAdmission);
    let nextWakeAt: number | null = null;
    let status: ScheduledSend["status"] = "failed";
    let errorMessage =
      error instanceof Error ? error.message : "Sending failed.";
    if (uncertain) {
      nextWakeAt = Date.now() + RECONCILE_MS;
      status = "uncertain";
      errorMessage =
        "Delivery is being confirmed. Check Sent before sending again.";
    } else if (retry) {
      // Every try stores the message again, so tries get further apart.
      const waitedMs = Date.now() - row.sendAt.getTime();
      if (waitedMs < MAX_RETRY_MS) {
        nextWakeAt =
          Date.now() + Math.min(60 * 60_000, Math.max(60_000, waitedMs));
        status = "scheduled";
        errorMessage =
          "Sending could not start. Your message is saved and will retry shortly.";
      } else {
        errorMessage =
          "Sending could not start. Return this message to Drafts to review it and try again.";
      }
    }
    await db
      .update(scheduledMailSend)
      .set({
        errorMessage,
        leaseToken: null,
        leaseUntil:
          status === "scheduled" && nextWakeAt !== null
            ? new Date(nextWakeAt)
            : null,
        nextWakeAt: nextWakeAt === null ? null : new Date(nextWakeAt),
        status,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(scheduledMailSend.id, row.id),
          eq(scheduledMailSend.leaseToken, token)
        )
      );
    if (!expected) {
      reportError(error, { operation: "scheduled-send-dispatch" });
    }
    await notifyMailbox(row);
    return { nextWakeAt };
  }
};

import { randomUUID } from "node:crypto";

import { AI_CREDIT_ADMISSION_BUSY_MESSAGE } from "@quieter/billing/ai-credit-errors";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  gmailAutoLabelEvent,
  mailAutoLabelFeedback,
  mailHistoryRun,
} from "@quieter/database/schema";
import { and, eq, exists, inArray, isNotNull, isNull, or } from "drizzle-orm";

export const AUTO_LABEL_BUDGET_RETRY_MS = 1000 * 60 * 60 * 6;

export const autoLabelBudgetDeferred = and(
  isNull(gmailAutoLabelEvent.mailHistoryRunId),
  isNull(gmailAutoLabelEvent.appliedAt),
  isNull(gmailAutoLabelEvent.labelIds),
  isNotNull(gmailAutoLabelEvent.lastError),
  or(
    eq(gmailAutoLabelEvent.attemptCount, 0),
    eq(gmailAutoLabelEvent.lastError, AI_CREDIT_ADMISSION_BUSY_MESSAGE)
  )
);

export const getOrCreateAutoLabelEvent = async (
  mailboxId: string,
  gmailMessageId: string,
  mailHistoryRunId?: string
) => {
  const now = new Date();
  await db
    .insert(gmailAutoLabelEvent)
    .values({
      createdAt: now,
      gmailMessageId,
      id: randomUUID(),
      mailHistoryRunId: mailHistoryRunId ?? null,
      mailboxId,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const [event] = await db
    .select()
    .from(gmailAutoLabelEvent)
    .where(
      and(
        eq(gmailAutoLabelEvent.mailboxId, mailboxId),
        eq(gmailAutoLabelEvent.gmailMessageId, gmailMessageId)
      )
    )
    .limit(1);
  if (event === undefined) {
    throw new Error("Could not create auto-label event.");
  }
  if ((event.mailHistoryRunId ?? null) === (mailHistoryRunId ?? null)) {
    return event;
  }
  if (!mailHistoryRunId || !event.mailHistoryRunId || event.appliedAt) {
    return null;
  }

  const [resumed] = await db
    .update(gmailAutoLabelEvent)
    .set({ mailHistoryRunId, nextAttemptAt: null, updatedAt: now })
    .where(
      and(
        eq(gmailAutoLabelEvent.id, event.id),
        eq(gmailAutoLabelEvent.mailboxId, mailboxId),
        eq(gmailAutoLabelEvent.mailHistoryRunId, event.mailHistoryRunId),
        isNull(gmailAutoLabelEvent.appliedAt),
        exists(
          db
            .select({ id: mailHistoryRun.id })
            .from(mailHistoryRun)
            .where(
              and(
                eq(mailHistoryRun.id, event.mailHistoryRunId),
                eq(mailHistoryRun.mailboxId, mailboxId),
                inArray(mailHistoryRun.state, ["done", "stopped"])
              )
            )
        )
      )
    )
    .returning();
  return resumed ?? null;
};

export const excludeRemovedLabels = async (
  event: typeof gmailAutoLabelEvent.$inferSelect,
  labelIds: string[]
) => {
  if (!event.mailHistoryRunId || labelIds.length === 0) {
    return labelIds;
  }
  const corrections = await db
    .select({ id: mailAutoLabelFeedback.labelId })
    .from(mailAutoLabelFeedback)
    .where(
      and(
        eq(mailAutoLabelFeedback.mailboxId, event.mailboxId),
        eq(mailAutoLabelFeedback.providerMessageId, event.gmailMessageId),
        eq(mailAutoLabelFeedback.signal, "removed")
      )
    );
  const removed = new Set(corrections.map(({ id }) => id));
  return labelIds.filter((id) => !removed.has(id));
};

export const deferAutoLabelAutomation = async (
  eventId: string,
  message: string,
  claim?: { claimUntil: Date; transaction?: DatabaseTransaction }
) => {
  const now = new Date();
  const [deferred] = await (claim?.transaction ?? db)
    .update(gmailAutoLabelEvent)
    .set({
      attemptCount: 0,
      lastError: message,
      nextAttemptAt: new Date(now.getTime() + AUTO_LABEL_BUDGET_RETRY_MS),
      updatedAt: now,
    })
    .where(
      and(
        eq(gmailAutoLabelEvent.id, eventId),
        claim
          ? eq(gmailAutoLabelEvent.nextAttemptAt, claim.claimUntil)
          : undefined
      )
    )
    .returning({ retryAt: gmailAutoLabelEvent.nextAttemptAt });
  if (!deferred?.retryAt) {
    throw new Error("Auto-label retry was not saved.");
  }
  return deferred.retryAt;
};

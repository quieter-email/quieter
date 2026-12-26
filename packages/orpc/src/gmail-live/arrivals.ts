import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  gmailAutoLabelEvent,
  gmailMessageWork,
  gmailWatchState,
  mailboxAgentEffect,
  mailboxAgentRun,
  mailboxVerificationCode,
  mailReminderSuggestion,
} from "@quieter/database/schema";
import { getGmailProfile } from "@quieter/gmail";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { runAuthorizedGmailMailbox } from "../gmail-mailbox-access";
import { enqueueMailDispatch } from "../mail-dispatch";

const settleArrivals = async (
  mailboxId: string,
  executor: DatabaseTransaction
) => {
  const now = new Date();
  await executor
    .update(gmailMessageWork)
    .set({
      actionsCompletedAt: sql`coalesce(${gmailMessageWork.actionsCompletedAt}, timezone('UTC', now()))`,
      completedAt: sql`coalesce(${gmailMessageWork.completedAt}, timezone('UTC', now()))`,
      lastError: null,
      newMailProcessedAt: sql`coalesce(${gmailMessageWork.newMailProcessedAt}, timezone('UTC', now()))`,
      updatedAt: now,
    })
    .where(
      and(
        eq(gmailMessageWork.mailboxId, mailboxId),
        or(
          isNull(gmailMessageWork.completedAt),
          isNotNull(gmailMessageWork.lastError),
          and(
            eq(gmailMessageWork.triggerActions, true),
            isNull(gmailMessageWork.actionsCompletedAt)
          )
        ),
        or(
          isNull(gmailMessageWork.leaseUntil),
          lte(gmailMessageWork.leaseUntil, now)
        )
      )
    );
  await executor
    .update(gmailAutoLabelEvent)
    .set({ appliedAt: now, updatedAt: now })
    .where(
      and(
        eq(gmailAutoLabelEvent.mailboxId, mailboxId),
        isNull(gmailAutoLabelEvent.appliedAt)
      )
    );
  await executor
    .update(mailboxVerificationCode)
    .set({ nextAttemptAt: null, processedAt: now, updatedAt: now })
    .where(
      and(
        eq(mailboxVerificationCode.mailboxId, mailboxId),
        isNull(mailboxVerificationCode.processedAt),
        or(
          isNull(mailboxVerificationCode.leaseUntil),
          lte(mailboxVerificationCode.leaseUntil, now)
        )
      )
    );
  await executor
    .update(mailboxAgentRun)
    .set({ finishedAt: now, status: "skipped", updatedAt: now })
    .where(
      and(
        eq(mailboxAgentRun.mailboxId, mailboxId),
        ne(mailboxAgentRun.triggerKind, "manual"),
        or(
          eq(mailboxAgentRun.status, "queued"),
          and(
            eq(mailboxAgentRun.status, "running"),
            or(
              lte(mailboxAgentRun.leaseExpiresAt, now),
              and(
                isNull(mailboxAgentRun.leaseExpiresAt),
                lte(
                  mailboxAgentRun.updatedAt,
                  new Date(now.getTime() - 60 * 60_000)
                )
              )
            ),
            sql`not exists (select 1 from ${mailboxAgentEffect} where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id})`
          )
        )
      )
    );
  await executor
    .update(mailReminderSuggestion)
    .set({ leaseToken: null, leaseUntil: null, status: "none" })
    .where(
      and(
        eq(mailReminderSuggestion.mailboxId, mailboxId),
        eq(mailReminderSuggestion.automatic, true),
        inArray(mailReminderSuggestion.status, ["pending", "deferred"]),
        or(
          isNull(mailReminderSuggestion.leaseUntil),
          lte(mailReminderSuggestion.leaseUntil, now)
        )
      )
    );
};

export const startEpoch = async ({
  mailboxId,
  ownerUserId,
  epoch,
}: {
  mailboxId: string;
  ownerUserId: string;
  epoch: number;
}) => {
  if (epoch <= 0) {
    return;
  }
  const key = eq(gmailWatchState.mailboxId, mailboxId);
  const fields = { epoch: gmailWatchState.liveEpoch };
  const [watch] = await db.select(fields).from(gmailWatchState).where(key);
  if ((watch?.epoch ?? 0) >= epoch) {
    return;
  }
  const { historyId } = await runAuthorizedGmailMailbox(
    { mailboxId, userId: ownerUserId },
    getGmailProfile
  );
  if (!historyId || !/^\d+$/u.test(historyId)) {
    throw new Error("Gmail profile did not include a valid history ID.");
  }
  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(gmailWatchState)
      .values({ createdAt: now, mailboxId, updatedAt: now })
      .onConflictDoNothing();
    const [locked] = await tx
      .select(fields)
      .from(gmailWatchState)
      .where(key)
      .for("update");
    if ((locked.epoch ?? 0) >= epoch) {
      return;
    }
    await settleArrivals(mailboxId, tx);
    await tx
      .update(gmailWatchState)
      .set({
        historyId,
        historyPageToken: null,
        lastReconciledAt: now,
        liveAfterHistoryId: historyId,
        liveEpoch: epoch,
        liveSince: now,
        recoveryAfter: null,
        recoveryBefore: null,
        recoveryPageToken: null,
        updatedAt: now,
        watchExpirationAt: null,
        watchRenewedAt: null,
        watchRetryAt: null,
      })
      .where(key);
    await enqueueMailDispatch(tx, {
      kind: "gmail",
      mailboxId,
      tasks: ["sync"],
    });
  });
};

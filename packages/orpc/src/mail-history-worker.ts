import { ORPCError } from "@orpc/server";
import { isAiCreditAdmissionBusy } from "@quieter/ai/errors";
import { AiProviderDeferredError } from "@quieter/ai/provider-admission";
import { MAIL_HISTORY_LIMIT_MESSAGE } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { mailHistoryRun } from "@quieter/database/schema";
import {
  GmailBackgroundQuotaDeferredError,
  isGmailRateLimitedError,
} from "@quieter/gmail";
import { reportError } from "@quieter/observability";
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";

import {
  historyAccess,
  requireHistoryManager,
  sameHistoryPayer,
} from "./mail-history";
import { processOlderMailAutomation } from "./mail-history-automation";
import { captureOlderMail } from "./mail-history-selection";
import {
  indexOlderMailMessages,
  SemanticSearchPreparationBusyError,
} from "./semantic-search";

const due = () =>
  and(
    eq(mailHistoryRun.state, "running"),
    or(
      isNull(mailHistoryRun.leaseExpiresAt),
      lte(mailHistoryRun.leaseExpiresAt, new Date())
    )
  );
export const listDueOlderMail = async () =>
  await db
    .select({ mailboxId: mailHistoryRun.mailboxId })
    .from(mailHistoryRun)
    .where(due())
    .orderBy(mailHistoryRun.startedAt)
    .limit(50);

const retryAt = (error: unknown) => {
  if (
    error instanceof GmailBackgroundQuotaDeferredError ||
    error instanceof AiProviderDeferredError
  ) {
    return error.retryAt;
  }
  if (isGmailRateLimitedError(error)) {
    return Date.now() + (error.retryAfterMs ?? 60_000);
  }
  if (
    isAiCreditAdmissionBusy(error) ||
    error instanceof SemanticSearchPreparationBusyError
  ) {
    return Date.now() + 5000;
  }
  return null;
};

export const processOlderMail = async (mailboxId: string) => {
  const leaseToken = crypto.randomUUID();
  const [run] = await db
    .update(mailHistoryRun)
    .set({ leaseExpiresAt: new Date(Date.now() + 120_000), leaseToken })
    .where(and(eq(mailHistoryRun.mailboxId, mailboxId), due()))
    .returning();
  if (run === undefined) {
    const [active] = await db
      .select({ at: mailHistoryRun.leaseExpiresAt })
      .from(mailHistoryRun)
      .where(
        and(
          eq(mailHistoryRun.mailboxId, mailboxId),
          eq(mailHistoryRun.state, "running")
        )
      );
    return {
      nextWakeAt:
        active === undefined
          ? null
          : (active.at?.getTime() ?? Date.now() + 1000),
    };
  }
  const lease = and(
    eq(mailHistoryRun.id, run.id),
    eq(mailHistoryRun.mailboxId, mailboxId),
    eq(mailHistoryRun.leaseToken, leaseToken)
  );
  const owned = and(
    lease,
    eq(mailHistoryRun.state, "running"),
    gt(mailHistoryRun.leaseExpiresAt, sql`timezone('UTC',clock_timestamp())`)
  );
  const release = { leaseExpiresAt: null, leaseToken: null };
  const scope = { mailboxId, userId: run.userId };
  let { processed } = run;
  try {
    const access = await historyAccess(scope);
    requireHistoryManager(access);
    if (!sameHistoryPayer(run, access)) {
      throw new ORPCError("CONFLICT", { message: "The payer has changed." });
    }
    const { provider } = access;
    const searchOnly =
      run.features.length === 1 && run.features[0] === "search";
    const batch = run.items.slice(processed, processed + (searchOnly ? 10 : 4));
    const valid = await captureOlderMail({
      ...scope,
      before: run.cutoff,
      days: run.days,
      messageIds: batch.map((item) => item.id),
      provider,
    });
    const job = { ...scope, leaseToken, mailHistoryRunId: run.id };
    if (searchOnly) {
      await indexOlderMailMessages({ ...job, messageIds: valid });
      processed += batch.length;
    } else {
      const deadline = Date.now() + 25_000;
      for (const item of batch) {
        if (valid.includes(item.id)) {
          for (const feature of item.features) {
            if (feature === "search") {
              await indexOlderMailMessages({ ...job, messageIds: [item.id] });
            } else {
              await processOlderMailAutomation({
                ...job,
                feature,
                messageId: item.id,
                provider,
              });
            }
          }
        }
        processed += 1;
        if (Date.now() > deadline) {
          break;
        }
        const [saved] = await db
          .update(mailHistoryRun)
          .set({ processed })
          .where(owned)
          .returning({ id: mailHistoryRun.id });
        if (saved === undefined) {
          break;
        }
      }
    }
    const done = processed >= run.count;
    await db
      .update(mailHistoryRun)
      .set({
        ...release,
        attempts: 0,
        items: done ? [] : undefined,
        processed,
        state: done ? "done" : "running",
      })
      .where(owned);
    return { nextWakeAt: done ? null : Date.now() + 1000 };
  } catch (error) {
    const limit =
      error instanceof ORPCError &&
      error.message === MAIL_HISTORY_LIMIT_MESSAGE;
    const deferred = retryAt(error);
    const creditBusy = isAiCreditAdmissionBusy(error);
    const previousAttempts = processed > run.processed ? 0 : run.attempts;
    const attempts =
      deferred === null || creditBusy ? previousAttempts + 1 : previousAttempts;
    const failed =
      attempts >= (creditBusy ? 15 : 3) ||
      (deferred === null && error instanceof ORPCError && error.status < 500);
    if (
      !limit &&
      deferred === null &&
      !(error instanceof ORPCError && error.status < 500)
    ) {
      reportError(error, { operation: "mail-history:process" });
    }
    let state: "running" | "limit" | "failed" = "running";
    if (limit) {
      state = "limit";
    } else if (failed) {
      state = "failed";
    }
    const nextWakeAt =
      state === "running"
        ? (deferred ?? Date.now() + 5000 * 2 ** attempts)
        : null;
    await db
      .update(mailHistoryRun)
      .set({
        attempts,
        leaseExpiresAt: nextWakeAt === null ? null : new Date(nextWakeAt),
        leaseToken: null,
        processed,
        state,
      })
      .where(owned);
    return { nextWakeAt };
  } finally {
    await db.update(mailHistoryRun).set(release).where(lease);
  }
};

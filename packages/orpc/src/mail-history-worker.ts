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
import {
  captureOlderMail,
  historyPage,
  selectOlderMail,
} from "./mail-history-selection";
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
    const range = run.page?.range ?? run.days;
    if (processed >= run.items.length && run.page?.next) {
      const selection = await selectOlderMail({
        ...scope,
        before: run.cutoff,
        cursor: run.page.next,
        features: run.features,
        provider,
        range,
        scanned: run.page.scanned,
      });
      const batch = historyPage(selection, range, run.features, run.page);
      const done = !batch.items.length && !batch.page.next;
      await db
        .update(mailHistoryRun)
        .set({
          ...release,
          attempts: 0,
          count: batch.count || run.count,
          items: batch.items,
          page: batch.page,
          processed: done ? batch.count || run.count : 0,
          state: done ? "done" : "running",
        })
        .where(owned);
      return { nextWakeAt: done ? null : Date.now() + 1000 };
    }
    const searchOnly =
      run.features.length === 1 && run.features[0] === "search";
    const batch = run.items.slice(processed, processed + (searchOnly ? 10 : 4));
    const valid = await captureOlderMail({
      ...scope,
      before: run.cutoff,
      messageIds: batch.map((item) => item.id),
      provider,
      range,
    });
    const job = { ...scope, leaseToken, mailHistoryRunId: run.id };
    if (searchOnly) {
      await indexOlderMailMessages({ ...job, messageIds: [...valid.keys()] });
      processed += batch.length;
    } else {
      const deadline = Date.now() + 25_000;
      for (const item of batch) {
        const message = valid.get(item.id);
        if (message) {
          for (const feature of item.features) {
            if (feature === "search") {
              await indexOlderMailMessages({ ...job, messageIds: [item.id] });
            } else if (
              message.inbound &&
              (feature !== "autoLabel" || message.inbox)
            ) {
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
    const pageFinished = processed >= run.items.length;
    const done = pageFinished && !run.page?.next;
    await db
      .update(mailHistoryRun)
      .set({
        ...release,
        attempts: 0,
        items: pageFinished ? [] : undefined,
        processed: pageFinished ? run.count : processed,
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
      attempts >= (creditBusy ? 20 : 3) ||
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
    let nextWakeAt = deferred ?? Date.now() + 5000 * 2 ** attempts;
    if (creditBusy && attempts > 2) {
      nextWakeAt = Date.now() + 60_000;
    }
    const wakeAt = state === "running" ? nextWakeAt : null;
    await db
      .update(mailHistoryRun)
      .set({
        attempts,
        leaseExpiresAt: wakeAt === null ? null : new Date(wakeAt),
        leaseToken: null,
        processed,
        state,
      })
      .where(owned);
    return { nextWakeAt: wakeAt };
  } finally {
    await db.update(mailHistoryRun).set(release).where(lease);
  }
};

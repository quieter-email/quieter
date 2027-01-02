import {
  sendAutoTopUpFailedEmail,
  UndeliverableAuthMailError,
} from "@quieter/auth/email";
import { checkTopUp, runAutoTopUp } from "@quieter/billing/top-ups";
import { db } from "@quieter/database/client";
import { accountDeadline, user } from "@quieter/database/schema";
import type { AccountDeadlineKind } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";

import { updatePlanState } from "./mail-domain/ended-plan";
import { updateStorageState } from "./mail-domain/full-storage";
import {
  sendIncomingMailNotice,
  updateIncomingMailState,
} from "./mail-domain/incoming-mail-limit";
import { sendStopNotice } from "./mail-domain/stop-steps";

const PAGE_SIZE = 20;
/** Someone else takes over when a run stops halfway. */
const LEASE_MS = 10 * 60_000;
const MAX_RETRY_MS = 6 * 3_600_000;

// Self-hosted businesses support manual purchases only.
const businessDeadlines: AccountDeadlineKind[] = [
  "incomingMail",
  "incomingMailNotice",
  "plan",
  "planNotice",
  "storage",
  "storageNotice",
  "topUpCheck",
];

const sendAutoTopUpNotice = async (userId: string) => {
  const [payer] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId));
  try {
    if (payer !== undefined) {
      await sendAutoTopUpFailedEmail(payer.email);
    }
  } catch (error) {
    // Another attempt cannot reach this address either.
    if (!(error instanceof UndeliverableAuthMailError)) {
      throw error;
    }
    reportError(error, { operation: "account-deadline:undeliverable-notice" });
  }
  return null;
};

/** Each looks at the stored state again, so running one twice changes nothing. */
const handlers: Record<
  AccountDeadlineKind,
  (subjectId: string, now: Date) => Promise<Date | null>
> = {
  autoTopUp: runAutoTopUp,
  autoTopUpNotice: sendAutoTopUpNotice,
  incomingMail: updateIncomingMailState,
  incomingMailNotice: sendIncomingMailNotice,
  plan: updatePlanState,
  planNotice: async (subjectId) => await sendStopNotice(subjectId, "plan"),
  storage: updateStorageState,
  storageNotice: async (subjectId) =>
    await sendStopNotice(subjectId, "storage"),
  topUpCheck: checkTopUp,
};

const claimDeadlines = async (now: Date) =>
  await db.transaction(async (transaction) => {
    const due = await transaction
      .select({
        kind: accountDeadline.kind,
        subjectId: accountDeadline.subjectId,
      })
      .from(accountDeadline)
      .where(
        and(
          lte(accountDeadline.dueAt, now),
          serverEnv.QUIETER_SELF_HOST_BUSINESS === true
            ? inArray(accountDeadline.kind, businessDeadlines)
            : undefined
        )
      )
      .orderBy(asc(accountDeadline.dueAt))
      .limit(PAGE_SIZE)
      .for("update", { skipLocked: true });
    if (due.length === 0) {
      return [];
    }
    return await transaction
      .update(accountDeadline)
      .set({
        attempts: sql`${accountDeadline.attempts} + 1`,
        dueAt: new Date(now.getTime() + LEASE_MS),
      })
      .where(
        or(
          ...due.map(({ kind, subjectId }) =>
            and(
              eq(accountDeadline.kind, kind),
              eq(accountDeadline.subjectId, subjectId)
            )
          )
        )
      )
      .returning();
  });

const runDeadline = async (
  claimed: typeof accountDeadline.$inferSelect,
  now: Date
) => {
  // A date set by someone else during the run stays, and runs again.
  const isUnchanged = and(
    eq(accountDeadline.kind, claimed.kind),
    eq(accountDeadline.subjectId, claimed.subjectId),
    eq(accountDeadline.dueAt, claimed.dueAt)
  );
  try {
    const next = await handlers[claimed.kind](claimed.subjectId, now);
    await (next === null
      ? db.delete(accountDeadline).where(isUnchanged)
      : db
          .update(accountDeadline)
          .set({ attempts: 0, dueAt: next })
          .where(isUnchanged));
  } catch (error) {
    reportError(error, { operation: `account-deadline:${claimed.kind}` });
    await db
      .update(accountDeadline)
      .set({
        dueAt: new Date(
          now.getTime() +
            Math.min(MAX_RETRY_MS, 60_000 * 2 ** (claimed.attempts - 1))
        ),
      })
      .where(isUnchanged);
  }
};

/** Runs one page of what is due. True when more may be waiting. */
export const runDueAccountDeadlines = async (now = new Date()) => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true &&
    serverEnv.QUIETER_SELF_HOST_BUSINESS !== true
  ) {
    return false;
  }
  const claimed = await claimDeadlines(now);
  const bySubject = Map.groupBy(claimed, ({ subjectId }) => subjectId);
  const run = async (deadline: typeof accountDeadline.$inferSelect) => {
    await runDeadline(deadline, now);
  };
  await Promise.all(
    [...bySubject.values()].map(async (deadlines) => {
      // A renewal in this batch can clear the pause behind a queued notice.
      const { changes = [], notices = [] } = Object.groupBy(
        deadlines,
        ({ kind }) => (kind.endsWith("Notice") ? "notices" : "changes")
      );
      await Promise.all(changes.map(run));
      await Promise.all(notices.map(run));
    })
  );
  return claimed.length === PAGE_SIZE;
};

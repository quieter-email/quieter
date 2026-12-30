import {
  sendAutoTopUpFailedEmail,
  UndeliverableAuthMailError,
} from "@quieter/auth/email";
import { checkTopUp, runAutoTopUp } from "@quieter/billing/top-ups";
import { db } from "@quieter/database/client";
import { accountDeadline, user } from "@quieter/database/schema";
import type { AccountDeadlineKind } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, asc, eq, lte, or, sql } from "drizzle-orm";

import {
  sendIncomingMailNotice,
  updateIncomingMailState,
} from "./mail-domain/incoming-mail-limit";

const PAGE_SIZE = 20;
/** Someone else takes over when a run stops halfway. */
const LEASE_MS = 10 * 60_000;
const MAX_RETRY_MS = 6 * 3_600_000;

/** Nothing can be sent to an address that refused for good, so that is the end. */
const send = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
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
  autoTopUpNotice: async (userId) =>
    await send(async () => {
      const [payer] = await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, userId));
      if (payer !== undefined) {
        await sendAutoTopUpFailedEmail(payer.email);
      }
    }),
  incomingMail: updateIncomingMailState,
  incomingMailNotice: async (userId) =>
    await send(async () => {
      await sendIncomingMailNotice(userId);
    }),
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
      .where(lte(accountDeadline.dueAt, now))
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
  const claimed = await claimDeadlines(now);
  await Promise.all(
    claimed.map(async (deadline) => {
      await runDeadline(deadline, now);
    })
  );
  return claimed.length === PAGE_SIZE;
};

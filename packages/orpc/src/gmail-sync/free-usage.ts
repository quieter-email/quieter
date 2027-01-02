import { db } from "@quieter/database/client";
import {
  billingEntitlementOverride,
  billingSubscription,
  gmailCapturedMessage,
  gmailWatchState,
  mailbox,
  organization,
  session,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  or,
  sql,
} from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { signalGmailMailbox } from "../mailbox/gmail-mailbox-signal";

const DAY_MS = 86_400_000;
const INACTIVE_AFTER_MS = 30 * DAY_MS;
/** A plan that ended recently still counts, so a late renewal loses nothing. */
const PLAN_GRACE_MS = 30 * DAY_MS;
const STORED_MAIL_MS = 90 * DAY_MS;
const PRUNE_BATCH_SIZE = 1000;
const PRUNE_BATCHES = 10;

const isMailboxPayer = (
  column:
    | typeof billingEntitlementOverride.userId
    | typeof billingSubscription.userId
) =>
  or(
    eq(column, mailbox.ownerUserId),
    sql`${column} = (
      select ${organization.billingOwnerUserId} from ${organization}
      where ${organization.id} = ${mailbox.organizationId}
    )`
  );

/** Neither the team's payer nor the mailbox owner has had a paid plan lately. */
const isOnFreePlan = (now: Date) =>
  and(
    notExists(
      db
        .select({ id: billingSubscription.id })
        .from(billingSubscription)
        .where(
          and(
            isMailboxPayer(billingSubscription.userId),
            or(
              gt(
                billingSubscription.currentPeriodEnd,
                new Date(now.getTime() - PLAN_GRACE_MS)
              ),
              // Not renewed on time, but not confirmed as ended either.
              inArray(billingSubscription.status, [
                "active",
                "past_due",
                "trialing",
              ])
            )
          )
        )
    ),
    notExists(
      db
        .select({ id: billingEntitlementOverride.id })
        .from(billingEntitlementOverride)
        .where(
          and(
            isMailboxPayer(billingEntitlementOverride.userId),
            isNull(billingEntitlementOverride.revokedAt),
            or(
              isNull(billingEntitlementOverride.expiresAt),
              gt(billingEntitlementOverride.expiresAt, now)
            )
          )
        )
    )
  );

/**
 * Background sync stops for a Free account nobody has opened for 30 days. It
 * picks up from the last known position when the owner comes back.
 */
export const pauseIdleGmailMailbox = async (
  mailboxId: string,
  now = new Date()
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return false;
  }
  const inactiveSince = new Date(now.getTime() - INACTIVE_AFTER_MS);
  const [watch] = await db
    .select({
      idle: sql<boolean>`${and(
        lt(gmailWatchState.createdAt, inactiveSince),
        or(
          isNull(gmailWatchState.ownerActiveAt),
          lt(gmailWatchState.ownerActiveAt, inactiveSince)
        ),
        notExists(
          db
            .select({ id: session.id })
            .from(session)
            .where(
              and(
                eq(session.userId, mailbox.ownerUserId),
                gt(session.updatedAt, inactiveSince)
              )
            )
        ),
        isOnFreePlan(now)
      )}`,
      syncPausedAt: gmailWatchState.syncPausedAt,
    })
    .from(gmailWatchState)
    .innerJoin(mailbox, eq(mailbox.id, gmailWatchState.mailboxId))
    .where(eq(gmailWatchState.mailboxId, mailboxId))
    .limit(1);
  if (watch === undefined) {
    return false;
  }
  if (watch.idle !== (watch.syncPausedAt !== null)) {
    await db
      .update(gmailWatchState)
      .set({ syncPausedAt: watch.idle ? now : null })
      .where(eq(gmailWatchState.mailboxId, mailboxId));
  }
  return watch.idle;
};

/** Records that the owner opened the app and restarts anything that was paused. */
export const recordGmailOwnerActivity = async (
  userId: string,
  now = new Date()
) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true && !serverEnv.GMAIL_PUBSUB_TOPIC) {
    return;
  }
  const owned = db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(and(eq(mailbox.ownerUserId, userId), eq(mailbox.provider, "gmail")));
  const paused = await db
    .select({ mailboxId: gmailWatchState.mailboxId })
    .from(gmailWatchState)
    .where(
      and(
        inArray(gmailWatchState.mailboxId, owned),
        isNotNull(gmailWatchState.syncPausedAt)
      )
    );
  await db
    .update(gmailWatchState)
    .set({ ownerActiveAt: now, syncPausedAt: null })
    .where(
      and(
        inArray(gmailWatchState.mailboxId, owned),
        or(
          isNull(gmailWatchState.ownerActiveAt),
          lt(gmailWatchState.ownerActiveAt, new Date(now.getTime() - DAY_MS)),
          isNotNull(gmailWatchState.syncPausedAt)
        )
      )
    );
  await Promise.all(
    paused.map(async ({ mailboxId }) => {
      const queued = await enqueueMailDispatch(db, {
        kind: "gmail",
        mailboxId,
        tasks: ["sync"],
      });
      if (!queued) {
        await signalGmailMailbox({ kind: "sync", mailboxId });
      }
    })
  );
};

/**
 * Gmail keeps the originals. Free accounts keep our copies for about 90 days.
 * Each mailbox removes its own while it syncs, also when the sync is paused.
 */
export const pruneFreeGmailCopies = async (
  mailboxId: string,
  now = new Date()
) => {
  const isExpired = and(
    eq(gmailCapturedMessage.mailboxId, mailboxId),
    lt(
      gmailCapturedMessage.capturedAt,
      new Date(now.getTime() - STORED_MAIL_MS)
    )
  );
  const [free] = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, mailboxId),
        exists(
          db
            .select({ id: gmailCapturedMessage.messageId })
            .from(gmailCapturedMessage)
            .where(isExpired)
        ),
        isOnFreePlan(now)
      )
    )
    .limit(1);
  if (free === undefined) {
    return;
  }
  for (let batch = 0; batch < PRUNE_BATCHES; batch += 1) {
    const expired = db
      .select({ messageId: gmailCapturedMessage.messageId })
      .from(gmailCapturedMessage)
      .where(isExpired)
      .orderBy(asc(gmailCapturedMessage.capturedAt))
      .limit(PRUNE_BATCH_SIZE);
    // oxlint-disable-next-line no-await-in-loop -- Small batches keep locks short.
    const rows = await db
      .delete(gmailCapturedMessage)
      .where(and(isExpired, inArray(gmailCapturedMessage.messageId, expired)))
      .returning({ messageId: gmailCapturedMessage.messageId });
    if (rows.length < PRUNE_BATCH_SIZE) {
      return;
    }
  }
};

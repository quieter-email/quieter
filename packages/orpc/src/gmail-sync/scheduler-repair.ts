import { db } from "@quieter/database/client";
import {
  gmailSchedulerEnrollment,
  gmailWatchState,
  mailbox,
} from "@quieter/database/schema";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";

const enrollLegacyGmailMailboxes = async (limit: number) => {
  const key = "mailbox-scheduler-v1";
  await db.transaction(async (tx) => {
    await tx
      .insert(gmailSchedulerEnrollment)
      .values({ key })
      .onConflictDoNothing();
    const [page] = await tx
      .select()
      .from(gmailSchedulerEnrollment)
      .where(eq(gmailSchedulerEnrollment.key, key))
      .for("update");
    if (page === undefined || page.completedAt !== null) {
      return;
    }
    const mailboxes = await tx
      .select({ mailboxId: mailbox.id })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.provider, "gmail"),
          eq(mailbox.status, "connected"),
          page.afterMailboxId === null
            ? undefined
            : gt(mailbox.id, page.afterMailboxId)
        )
      )
      .orderBy(asc(mailbox.id))
      .limit(limit)
      .for("key share");
    const now = new Date();
    if (mailboxes.length > 0) {
      await tx
        .insert(gmailWatchState)
        .values(
          mailboxes.map(({ mailboxId }) => ({
            createdAt: now,
            mailboxId,
            updatedAt: now,
          }))
        )
        .onConflictDoNothing();
    }
    await tx
      .update(gmailSchedulerEnrollment)
      .set({
        afterMailboxId: mailboxes.at(-1)?.mailboxId ?? page.afterMailboxId,
        completedAt: mailboxes.length < limit ? now : null,
      })
      .where(eq(gmailSchedulerEnrollment.key, key));
  });
};

export const claimGmailSchedulerRepairs = async (limit = 500) => {
  await enrollLegacyGmailMailboxes(limit);
  const now = new Date();
  const repairAt = sql`coalesce(${gmailWatchState.schedulerRepairAt}, '-infinity'::timestamp)`;
  return await db.transaction(async (tx) => {
    const due = tx
      .select({ id: gmailWatchState.mailboxId })
      .from(gmailWatchState)
      .innerJoin(mailbox, eq(mailbox.id, gmailWatchState.mailboxId))
      .where(and(eq(mailbox.status, "connected"), lte(repairAt, now)))
      .orderBy(asc(repairAt), asc(gmailWatchState.mailboxId))
      .limit(limit)
      .for("update", { of: gmailWatchState, skipLocked: true });
    return await tx
      .update(gmailWatchState)
      .set({ schedulerRepairAt: new Date(now.getTime() + 10 * 60_000) })
      .where(inArray(gmailWatchState.mailboxId, due))
      .returning({ mailboxId: gmailWatchState.mailboxId });
  });
};

export const recordGmailSchedulerHeartbeat = async (mailboxId: string) => {
  await db
    .update(gmailWatchState)
    .set({ schedulerRepairAt: new Date(Date.now() + 4 * 60 * 60_000) })
    .where(eq(gmailWatchState.mailboxId, mailboxId));
};

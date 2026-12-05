import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { bulkMailJob, mailboxChangeHead } from "@quieter/database/schema";
import { and, eq, gt, isNull, lte, or } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { appendMailboxChange, publishMailboxChange } from "../mailbox-changes";

const REFRESH_INTERVAL_MS = 15_000;

export const isBulkMailChangingMailbox = async (
  mailboxId: string,
  database: Pick<DatabaseTransaction, "select"> = db
) => {
  const [job] = await database
    .select({ id: bulkMailJob.id })
    .from(bulkMailJob)
    .where(
      and(
        eq(bulkMailJob.mailboxId, mailboxId),
        or(
          eq(bulkMailJob.status, "running"),
          eq(bulkMailJob.inFlight, true),
          and(
            gt(bulkMailJob.changed, 0),
            gt(
              bulkMailJob.updatedAt,
              new Date(Date.now() - REFRESH_INTERVAL_MS)
            )
          )
        )
      )
    )
    .limit(1);
  return job !== undefined;
};

export const deferBulkMailboxRefresh = async (
  tx: DatabaseTransaction,
  mailboxId: string
) => {
  const dueAt = new Date(Date.now() + REFRESH_INTERVAL_MS);
  const [scheduled] = await tx
    .insert(mailboxChangeHead)
    .values({ bulkRefreshAt: dueAt, mailboxId, version: 0n })
    .onConflictDoUpdate({
      set: { bulkRefreshAt: dueAt },
      setWhere: isNull(mailboxChangeHead.bulkRefreshAt),
      target: mailboxChangeHead.mailboxId,
    })
    .returning({ mailboxId: mailboxChangeHead.mailboxId });
  if (scheduled !== undefined) {
    await enqueueMailDispatch(tx, {
      dueAt: dueAt.getTime(),
      kind: "maintenance",
      scopeKey: mailboxId,
      task: "bulk-mail-jobs",
    });
  }
};

export const flushBulkMailboxRefresh = async (mailboxId: string) => {
  const committed = await db.transaction(async (tx) => {
    const [due] = await tx
      .update(mailboxChangeHead)
      .set({ bulkRefreshAt: null })
      .where(
        and(
          eq(mailboxChangeHead.mailboxId, mailboxId),
          lte(mailboxChangeHead.bulkRefreshAt, new Date())
        )
      )
      .returning({ mailboxId: mailboxChangeHead.mailboxId });
    if (due === undefined) {
      return null;
    }
    return await appendMailboxChange(tx, {
      changes: [{ kind: "mailbox.reconcile" }],
      mailboxId,
    });
  });
  await publishMailboxChange(committed);
};

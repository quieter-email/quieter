import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { mailboxChangeHead } from "@quieter/database/schema";
import { and, eq, isNull, lte } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { BULK_MAIL_REFRESH_INTERVAL_MS } from "../mail-updates";
import { appendMailboxChange, publishMailboxChange } from "../mailbox-changes";

export const deferBulkMailboxRefresh = async (
  tx: DatabaseTransaction,
  mailboxId: string
) => {
  const dueAt = new Date(Date.now() + BULK_MAIL_REFRESH_INTERVAL_MS);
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

import { db } from "@quieter/database/client";
import { managedImapSession } from "@quieter/database/schema";
import { asc, inArray, lte, sql } from "drizzle-orm";

const IMAP_SESSION_RETENTION_BATCH_SIZE = 5000;

export const cleanupExpiredImapSessions = async (now = new Date()) => {
  const expiredSessions = db
    .select({ id: managedImapSession.id })
    .from(managedImapSession)
    .where(lte(managedImapSession.expiresAt, now))
    .orderBy(asc(managedImapSession.expiresAt), asc(managedImapSession.id))
    .limit(IMAP_SESSION_RETENTION_BATCH_SIZE)
    .for("update", { skipLocked: true });
  const removed = await db
    .delete(managedImapSession)
    .where(inArray(managedImapSession.id, expiredSessions))
    .returning({ id: managedImapSession.id });
  return { deleted: removed.length };
};

export const readNextImapSessionRetentionWake = async () => {
  const [wake] = await db
    .select({
      at: sql<
        number | string | null
      >`ceil(extract(epoch from min(${managedImapSession.expiresAt})) * 1000)`,
    })
    .from(managedImapSession);
  if (wake?.at === null || wake?.at === undefined) {
    return null;
  }
  return Math.max(0, Number(wake.at));
};

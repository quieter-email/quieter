import { db } from "@quieter/database/client";
import { managedImapSession } from "@quieter/database/schema";
import { asc, inArray, lte } from "drizzle-orm";

export const cleanupExpiredImapSessions = async (now = new Date()) => {
  const expiredSessions = db
    .select({ id: managedImapSession.id })
    .from(managedImapSession)
    .where(lte(managedImapSession.expiresAt, now))
    .orderBy(asc(managedImapSession.expiresAt))
    .limit(5000)
    .for("update", { skipLocked: true });
  await db
    .delete(managedImapSession)
    .where(inArray(managedImapSession.id, expiredSessions));
};

import type { DatabaseTransaction } from "@quieter/database/client";
import type { ManagedMailRawObjectProvider } from "@quieter/database/schema";
import {
  mailMessageImportance,
  mailObjectCleanup,
  managedMailMessage,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import {
  and,
  eq,
  inArray,
  isNotNull,
  lte,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

const RELEASE_DELAY_MS = 24 * 60 * 60_000;

/**
 * Schedules the stored files of these messages for removal. Call it before the
 * rows are deleted, in the same transaction. The cleanup keeps every file that
 * another message or a running send still uses. A file that is already
 * scheduled keeps its date, because it can still be on its way to another
 * mailbox. The database moves that date up when the last row is deleted.
 */
export const releaseManagedMailObjects = async (
  tx: DatabaseTransaction,
  messages: SQL | undefined,
  now: Date
) => {
  const objects = tx
    .select({
      bucket: sql<string>`${managedMailMessage.rawObjectBucket}`.as("bucket"),
      key: sql<string>`${managedMailMessage.rawObjectKey}`.as("key"),
      provider:
        sql<ManagedMailRawObjectProvider>`${managedMailMessage.rawObjectProvider}`.as(
          "provider"
        ),
    })
    .from(managedMailMessage)
    .where(
      and(
        messages,
        isNotNull(managedMailMessage.rawObjectProvider),
        ne(managedMailMessage.rawObjectBucket, ""),
        ne(managedMailMessage.rawObjectKey, "")
      )
    )
    .union(
      tx
        .select({
          bucket: sql<string>`${managedMailMessage.s3Bucket}`.as("bucket"),
          key: sql<string>`${managedMailMessage.s3Key}`.as("key"),
          provider: sql<ManagedMailRawObjectProvider>`'s3'`.as("provider"),
        })
        .from(managedMailMessage)
        .where(
          and(
            messages,
            ne(managedMailMessage.s3Bucket, ""),
            ne(managedMailMessage.s3Key, "")
          )
        )
    )
    .as("released_objects");
  const releasedAt = sql<Date>`${now.toISOString()}::timestamp`;
  await tx
    .insert(mailObjectCleanup)
    .select(
      tx
        .select({
          bucket: objects.bucket,
          createdAt: releasedAt.as("createdAt"),
          id: sql<string>`gen_random_uuid()::text`.as("id"),
          key: objects.key,
          notBefore: sql<Date>`${new Date(
            now.getTime() + RELEASE_DELAY_MS
          ).toISOString()}::timestamp`.as("notBefore"),
          provider: objects.provider,
        })
        .from(objects)
    )
    .onConflictDoNothing({
      target: [
        mailObjectCleanup.provider,
        mailObjectCleanup.bucket,
        mailObjectCleanup.key,
      ],
    });
};

/**
 * Deletes messages for good, with their files and everything derived from them.
 * Only mail in Trash or Spam qualifies, so a message that someone restored in
 * the meantime stays. So does sent mail that is not fully recorded yet, because
 * finishing it would bring the message back. With `discardedBefore`, so does
 * mail that moved there later. The caller checks access and publishes the change.
 */
export const deleteManagedMessages = async (
  tx: DatabaseTransaction,
  input: { discardedBefore?: Date; mailboxId: string; messageIds: string[] }
) => {
  const deletable = await tx
    .select({
      id: managedMailMessage.id,
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.mailboxId),
        inArray(managedMailMessage.id, input.messageIds),
        inArray(managedMailMessage.mailboxState, ["spam", "trash"]),
        input.discardedBefore === undefined
          ? undefined
          : lte(managedMailMessage.discardedAt, input.discardedBefore),
        notExists(
          tx
            .select({ id: organizationMailSendIdempotency.id })
            .from(organizationMailSendIdempotency)
            .where(
              and(
                eq(organizationMailSendIdempotency.id, managedMailMessage.id),
                eq(organizationMailSendIdempotency.status, "accepted")
              )
            )
        )
      )
    )
    .orderBy(managedMailMessage.id)
    .for("update");
  if (deletable.length === 0) {
    return [];
  }
  const ids = deletable.map(({ id }) => id);
  const messages = and(
    eq(managedMailMessage.mailboxId, input.mailboxId),
    inArray(managedMailMessage.id, ids)
  );
  await releaseManagedMailObjects(tx, messages, new Date());
  await tx
    .delete(mailMessageImportance)
    .where(
      and(
        eq(mailMessageImportance.mailboxId, input.mailboxId),
        inArray(mailMessageImportance.messageId, ids)
      )
    );
  await tx.delete(managedMailMessage).where(messages);
  return deletable;
};

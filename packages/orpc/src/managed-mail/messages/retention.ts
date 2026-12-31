import { db } from "@quieter/database/client";
import {
  managedMailMessage,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import { DISCARDED_MAIL_DAYS } from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";
import { and, asc, eq, lte, notExists, sql } from "drizzle-orm";

import { publishMailboxChange } from "../../mailbox-changes";
import { appendManagedMailboxContentChange } from "../changes";
import { deleteManagedMessages } from "./permanent-deletion";

/** One change can name at most this many messages. */
const PAGE_SIZE = 100;

const deleteExpired = async (input: {
  discardedBefore: Date;
  mailboxId: string;
  messageIds: string[];
}) => {
  const committed = await db.transaction(async (tx) => {
    const deleted = await deleteManagedMessages(tx, input);
    return deleted.length === 0
      ? null
      : await appendManagedMailboxContentChange(tx, {
          changes: deleted.map(({ id, threadId }) => ({
            kind: "message.deleted",
            messageId: id,
            threadId,
          })),
          mailboxId: input.mailboxId,
        });
  });
  await publishMailboxChange(committed);
};

/**
 * Deletes one page of mail that has been in Trash or Spam for too long. An
 * index holds only the mail in those folders, so this never visits a mailbox
 * without due mail. A mailbox that fails is reported and skipped until the next
 * round. Returns where to continue, or null at the end.
 */
export const deleteExpiredDiscardedMail = async (
  cursor: string | null,
  now = new Date()
) => {
  const discardedBefore = new Date(
    now.getTime() - DISCARDED_MAIL_DAYS * 86_400_000
  );
  const [afterDate, afterId] = cursor?.split(" ") ?? [];
  const due = await db
    .select({
      discardedAt: sql<Date>`${managedMailMessage.discardedAt}`.mapWith(
        managedMailMessage.discardedAt
      ),
      id: managedMailMessage.id,
      mailboxId: managedMailMessage.mailboxId,
    })
    .from(managedMailMessage)
    .where(
      and(
        lte(managedMailMessage.discardedAt, discardedBefore),
        afterDate === undefined || afterId === undefined
          ? undefined
          : sql`(${managedMailMessage.discardedAt}, ${managedMailMessage.id}) > (${afterDate}::timestamp, ${afterId})`,
        // The deletion keeps these too, until the send is fully recorded.
        notExists(
          db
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
    .orderBy(asc(managedMailMessage.discardedAt), asc(managedMailMessage.id))
    .limit(PAGE_SIZE);
  for (const [mailboxId, messages] of Map.groupBy(
    due,
    (message) => message.mailboxId
  )) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- One short transaction at a time keeps this in the background.
      await deleteExpired({
        discardedBefore,
        mailboxId,
        messageIds: messages.map(({ id }) => id),
      });
    } catch (error) {
      reportError(error, { operation: "mail-retention" });
    }
  }
  const last = due.at(-1);
  return due.length < PAGE_SIZE || last === undefined
    ? null
    : `${last.discardedAt.toISOString()} ${last.id}`;
};

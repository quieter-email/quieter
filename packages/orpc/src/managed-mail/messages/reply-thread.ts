import type { DatabaseExecutor } from "@quieter/database/client";
import { managedMailMessage } from "@quieter/database/schema";
import { and, desc, eq, inArray } from "drizzle-orm";

export const findManagedReplyThread = async (
  database: DatabaseExecutor,
  input: {
    directParentId?: string;
    lockReferencedMessage?: boolean;
    mailboxId: string;
    referenceIds: string[];
  }
): Promise<string | null> => {
  if (input.referenceIds.length === 0) {
    return null;
  }
  const query = database
    .select({ threadId: managedMailMessage.threadId })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.mailboxId),
        inArray(managedMailMessage.messageHeaderId, input.referenceIds)
      )
    )
    .orderBy(
      ...(input.directParentId
        ? [desc(eq(managedMailMessage.messageHeaderId, input.directParentId))]
        : []),
      desc(managedMailMessage.sentAt)
    )
    .limit(1);
  const [message] = await (input.lockReferencedMessage === true
    ? query.for("key share")
    : query);
  return message?.threadId ?? null;
};

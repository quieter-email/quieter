import type { DatabaseExecutor } from "@quieter/database/client";
import { mailboxSenderRule } from "@quieter/database/schema";
import { parseIncomingSenderAddress } from "@quieter/mail/raw-message";
import { and, eq, isNull, lt } from "drizzle-orm";

export const senderRuleScope = (
  mailboxId: string,
  ownerUserId: string | null
) =>
  and(
    eq(mailboxSenderRule.mailboxId, mailboxId),
    ownerUserId === null
      ? isNull(mailboxSenderRule.ownerUserId)
      : eq(mailboxSenderRule.ownerUserId, ownerUserId)
  );

export const getSenderRuleAction = async (
  database: DatabaseExecutor,
  input: {
    headers: readonly { name: string; value: string }[];
    mailboxId: string;
    ownerUserId: string | null;
    receivedAt: Date;
  }
) => {
  const from = input.headers.filter(
    (header) => header.name.toLowerCase() === "from"
  );
  const sender =
    from.length === 1 ? parseIncomingSenderAddress(from[0].value) : null;
  if (!sender) {
    return null;
  }
  const [rule] = await database
    .select({ action: mailboxSenderRule.action })
    .from(mailboxSenderRule)
    .where(
      and(
        senderRuleScope(input.mailboxId, input.ownerUserId),
        eq(mailboxSenderRule.sender, sender),
        lt(mailboxSenderRule.createdAt, input.receivedAt)
      )
    );
  return rule?.action ?? null;
};

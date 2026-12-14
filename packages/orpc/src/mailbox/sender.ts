import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { outboundMailDomainReady } from "@quieter/database/mail-domain-state";
import { agentInbox, mailbox, mailDomain } from "@quieter/database/schema";
import { composeSenderAddressSchema } from "@quieter/mail/compose/sender";
import { and, eq, ne, sql } from "drizzle-orm";

import { currentAgentReservation } from "./agent-restrictions";

export const mailboxSenderDomainJoin = and(
  eq(mailDomain.catchAllMailboxId, mailbox.id),
  eq(mailDomain.organizationId, mailbox.organizationId),
  eq(mailDomain.mode, "send_and_receive"),
  outboundMailDomainReady,
  eq(mailbox.provider, "managed")
);

export const getMailboxSenderDomain = async (
  mailboxId: string,
  database: Pick<typeof db, "select"> = db
): Promise<string | null> => {
  const query = database
    .select({ domain: mailDomain.domain })
    .from(mailDomain)
    .innerJoin(mailbox, mailboxSenderDomainJoin)
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  const [record] = await (database === db
    ? query
    : query.for("share", { of: mailDomain }));
  return record?.domain ?? null;
};

export const lockMailboxAddress = async (
  transaction: Pick<DatabaseTransaction, "execute">,
  address: string
) => {
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["mailbox-address", address])}, 0))`
  );
};

export const resolveComposeSenderAddress = async (
  input: {
    mailbox: Pick<
      typeof mailbox.$inferSelect,
      "emailAddress" | "id" | "provider"
    >;
    senderAddress?: string;
    mode: "draft" | "send";
  },
  transaction?: Pick<DatabaseTransaction, "execute" | "select">
): Promise<string> => {
  const address = input.senderAddress?.trim().toLowerCase() ?? "";
  const { emailAddress, id, provider } = input.mailbox;
  const wildcard = emailAddress.startsWith("*@");
  if ((!address || address === emailAddress.toLowerCase()) && !wildcard) {
    return emailAddress;
  }
  if (!address && wildcard) {
    if (input.mode === "draft") {
      return emailAddress;
    }
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose which address to send from.",
    });
  }

  const database = transaction ?? db;
  const domain =
    provider === "managed" ? await getMailboxSenderDomain(id, database) : null;
  if (domain === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This mailbox can't choose its sending address.",
    });
  }
  if (
    !address.endsWith(`@${domain}`) ||
    !composeSenderAddressSchema.safeParse(address).success
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `You can only send from addresses at ${domain}.`,
    });
  }
  if (transaction !== undefined) {
    await lockMailboxAddress(transaction, address);
  }
  const [owner] = await database
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(and(eq(mailbox.emailAddress, address), ne(mailbox.id, id)))
    .unionAll(
      database
        .select({ id: agentInbox.id })
        .from(agentInbox)
        .where(
          and(eq(agentInbox.emailAddress, address), currentAgentReservation)
        )
    )
    .limit(1);
  if (owner !== undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This From address is unavailable. Choose a different address.",
    });
  }
  return address;
};

export const resolveOptionalDraftSender = async (
  selectedMailbox: Parameters<typeof resolveComposeSenderAddress>[0]["mailbox"],
  senderAddress?: string
): Promise<string | undefined> => {
  if (!senderAddress || senderAddress === selectedMailbox.emailAddress) {
    return undefined;
  }
  try {
    return await resolveComposeSenderAddress({
      mailbox: selectedMailbox,
      mode: "draft",
      senderAddress,
    });
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== "BAD_REQUEST") {
      throw error;
    }
    return undefined;
  }
};

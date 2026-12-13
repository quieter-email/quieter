import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { outboundMailDomainReady } from "@quieter/database/mail-domain-state";
import {
  agentCredential,
  agentInbox,
  mailbox,
  mailDomain,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { parseSendSender } from "@quieter/mail/send";
import { and, eq, inArray, or, sql } from "drizzle-orm";

import {
  activeCredential,
  activeInbox,
  ownedInboxQuery,
} from "./agent-inboxes/access";
import { currentAgentReservation } from "./mailbox/agent-restrictions";

export class OrganizationMailSendError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly recipient?: string;

  constructor(
    message: string,
    status: number,
    details?: { code: string; recipient?: string }
  ) {
    super(message);
    this.name = "OrganizationMailSendError";
    this.status = status;
    this.code = details?.code;
    this.recipient = details?.recipient;
  }
}

type SenderAuthorization = {
  organizationId: string;
  sender: string;
  mailboxId?: string;
  agentCredentialId?: string;
  actorUserId?: string;
};

const DAILY_AGENT_RECIPIENT_LIMIT = 100;

export const checkAgentRecipientBudgetUnderTeamLock = async (
  transaction: DatabaseTransaction,
  input: {
    agentCredentialId?: string;
    organizationId: string;
    recipientCount: number;
    senderAddress: string;
  }
) => {
  if (
    input.agentCredentialId === undefined &&
    !input.senderAddress.endsWith(`@${AGENT_INBOX_DOMAIN}`)
  ) {
    return null;
  }
  const sends = organizationMailSendIdempotency;
  const [usage] = await transaction
    .select({
      recipients:
        sql`coalesce(sum((${sends.snapshot}->>'agentRecipientCount')::integer), 0)`.mapWith(
          Number
        ),
    })
    .from(sends)
    .where(
      and(
        eq(sends.organizationId, input.organizationId),
        sql`${sends.attemptedAt} >= now() - interval '24 hours'`,
        sql`${sends.snapshot}->>'agentRecipientCount' is not null`,
        inArray(sends.status, [
          "submitting",
          "accepted",
          "completed",
          "unknown",
        ])
      )
    );
  if (
    (usage?.recipients ?? 0) + input.recipientCount >
    DAILY_AGENT_RECIPIENT_LIMIT
  ) {
    throw new OrganizationMailSendError(
      "Your team has reached its daily agent sending limit.",
      429,
      { code: "agent_send_limit" }
    );
  }
  return input.recipientCount;
};

export const assertOrganizationOwnsVerifiedSenderDomain = async (
  input: SenderAuthorization,
  transaction?: DatabaseTransaction
) => {
  const address = parseSendSender(input.sender)?.address;
  const domain = address?.split("@")[1];
  if (!domain || !address) {
    throw new OrganizationMailSendError(
      "Sender must be an email address.",
      400
    );
  }
  const database = transaction ?? db;
  const reservationQuery = database
    .select({
      active: sql<boolean>`${activeInbox}`,
      actor: agentInbox.credentialId,
      address: agentInbox.emailAddress,
      domainId: agentInbox.domainId,
      mailboxId: agentInbox.mailboxId,
      organizationId: agentInbox.organizationId,
    })
    .from(agentInbox)
    .where(
      or(
        and(eq(agentInbox.emailAddress, address), currentAgentReservation),
        input.mailboxId === undefined
          ? undefined
          : eq(agentInbox.mailboxId, input.mailboxId)
      )
    )
    .limit(1);
  const [reservation] = await (transaction === undefined
    ? reservationQuery
    : reservationQuery.for("share"));
  const hosted = domain === AGENT_INBOX_DOMAIN;
  if (
    reservation !== undefined ||
    hosted ||
    input.agentCredentialId !== undefined
  ) {
    if (
      reservation === undefined ||
      input.mailboxId === undefined ||
      !reservation.active ||
      reservation.mailboxId !== input.mailboxId ||
      reservation.address !== address ||
      reservation.organizationId !== input.organizationId ||
      hosted !== (reservation.domainId === null) ||
      (hosted && serverEnv.QUIETER_AGENT_INBOXES_ENABLED !== true) ||
      (input.agentCredentialId !== undefined &&
        reservation.actor !== input.agentCredentialId)
    ) {
      throw new OrganizationMailSendError(
        "This agent inbox cannot send mail.",
        403
      );
    }
    if (input.agentCredentialId === undefined) {
      const mailboxQuery = database
        .select({ id: mailbox.id })
        .from(mailbox)
        .where(
          and(
            eq(mailbox.id, input.mailboxId),
            eq(mailbox.provider, "managed"),
            eq(mailbox.status, "connected"),
            eq(mailbox.organizationId, input.organizationId),
            eq(mailbox.emailAddress, address)
          )
        );
      const [active] = await (transaction === undefined
        ? mailboxQuery
        : mailboxQuery.for("share"));
      if (active === undefined) {
        throw new OrganizationMailSendError(
          "This agent inbox cannot send mail.",
          403
        );
      }
    } else {
      if (!input.actorUserId) {
        throw new OrganizationMailSendError(
          "This agent cannot send from this inbox.",
          403
        );
      }
      const authority = ownedInboxQuery(database)
        .where(
          and(
            activeInbox,
            eq(mailbox.id, input.mailboxId),
            eq(agentCredential.id, input.agentCredentialId),
            eq(agentCredential.userId, input.actorUserId),
            eq(agentCredential.canSend, true),
            reservation.domainId === null
              ? eq(agentCredential.allowPlatform, true)
              : sql`${agentCredential.domainIds} ? ${reservation.domainId}`,
            activeCredential
          )
        )
        .limit(1);
      const [authorized] = await (transaction === undefined
        ? authority
        : authority.for("share"));
      if (authorized === undefined) {
        throw new OrganizationMailSendError(
          "This agent cannot send from this inbox.",
          403
        );
      }
    }
    if (hosted) {
      return domain;
    }
  }

  const domainQuery = database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.organizationId, input.organizationId),
        eq(mailDomain.domain, domain),
        reservation?.domainId
          ? and(
              eq(mailDomain.id, reservation.domainId),
              eq(mailDomain.mode, "send_and_receive")
            )
          : undefined,
        outboundMailDomainReady
      )
    )
    .limit(1);
  const [ownedDomain] = await (transaction === undefined
    ? domainQuery
    : domainQuery.for("share"));
  if (ownedDomain === undefined) {
    throw new OrganizationMailSendError(
      "Sender domain is not verified for this team.",
      403,
      { code: "sender_domain_unverified" }
    );
  }
  return domain;
};

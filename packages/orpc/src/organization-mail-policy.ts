import { organizationsOnSameBill } from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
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
import { isMailDomainAllowed } from "@quieter/mail/staging-recipients";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";

import {
  activeCredential,
  agentSecretVersion,
  activeInbox,
  lockActiveAgentCredential,
  ownedInboxQuery,
} from "./agent-inboxes/access";
import { currentAgentReservation } from "./mailbox/agent-restrictions";

export class OrganizationMailSendError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly recipient?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    details?: { code: string; recipient?: string; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = "OrganizationMailSendError";
    this.status = status;
    this.code = details?.code;
    this.recipient = details?.recipient;
    this.retryAfterSeconds = details?.retryAfterSeconds;
  }
}

type SenderAuthorization = {
  agentSecretVersion?: string;
  organizationId: string;
  sender: string;
  mailboxId?: string;
  agentCredentialId?: string;
  actorUserId?: string;
};

export const DAILY_AGENT_RECIPIENT_LIMIT = 100;

/** Sends from every team on the same bill share one daily allowance. */
export const agentRecipientWindow = async (
  organizationId: string,
  database: DatabaseExecutor = db
) => {
  const sends = organizationMailSendIdempotency;
  return await database
    .select({
      credentialId: sql<string | null>`${sends.snapshot}->>'agentCredentialId'`,
      recipients:
        sql`(${sends.snapshot}->>'agentRecipientCount')::integer`.mapWith(
          Number
        ),
      retryAt: sql`${sends.attemptedAt} + interval '24 hours'`.mapWith(
        sends.attemptedAt
      ),
    })
    .from(sends)
    .where(
      and(
        inArray(
          sends.organizationId,
          organizationsOnSameBill(database, organizationId)
        ),
        sql`${sends.attemptedAt} > now() - interval '24 hours'`,
        sql`${sends.snapshot}->>'agentRecipientCount' is not null`,
        inArray(sends.status, [
          "submitting",
          "accepted",
          "completed",
          "unknown",
        ])
      )
    )
    .orderBy(desc(sends.attemptedAt));
};

export const checkAgentRecipientBudget = async (
  input: {
    agentCredentialId?: string;
    organizationId: string;
    recipientCount: number;
    senderDomain: string;
  },
  database: DatabaseExecutor = db
) => {
  if (
    input.agentCredentialId === undefined &&
    input.senderDomain !== AGENT_INBOX_DOMAIN
  ) {
    return null;
  }
  if (input.recipientCount > DAILY_AGENT_RECIPIENT_LIMIT) {
    throw new OrganizationMailSendError(
      `Send to at most ${DAILY_AGENT_RECIPIENT_LIMIT} recipients at a time.`,
      400
    );
  }
  const window = await agentRecipientWindow(input.organizationId, database);
  let count = input.recipientCount;
  // Newest first. The first send that puts us over must expire before this request fits.
  for (const send of window) {
    count += send.recipients;
    if (count > DAILY_AGENT_RECIPIENT_LIMIT) {
      throw new OrganizationMailSendError(
        `This plan has reached its agent sending limit. Try again after ${send.retryAt.toISOString()}.`,
        429,
        {
          code: "agent_send_limit",
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((send.retryAt.getTime() - Date.now()) / 1000)
          ),
        }
      );
    }
  }
  return input.recipientCount;
};

const authorizeAgentSender = async (
  input: SenderAuthorization,
  credentialId: string,
  address: string,
  hosted: boolean,
  transaction?: DatabaseTransaction
) => {
  if (
    !input.mailboxId ||
    !input.actorUserId ||
    !input.agentSecretVersion ||
    (transaction &&
      !(await lockActiveAgentCredential(transaction, credentialId)))
  ) {
    throw new OrganizationMailSendError(
      "This agent cannot send from this inbox.",
      403
    );
  }
  const query = ownedInboxQuery(transaction)
    .where(
      and(
        activeCredential,
        activeInbox,
        eq(agentCredential.id, credentialId),
        eq(agentSecretVersion, input.agentSecretVersion),
        eq(agentCredential.userId, input.actorUserId),
        eq(agentCredential.organizationId, input.organizationId),
        eq(agentCredential.canSend, true),
        eq(mailbox.id, input.mailboxId),
        eq(agentInbox.emailAddress, address),
        hosted
          ? and(
              sql`${agentInbox.domainId} is null`,
              eq(agentCredential.allowPlatform, true)
            )
          : sql`${agentCredential.domainIds} ? ${agentInbox.domainId}`
      )
    )
    .limit(1);
  const [authorized] = await (transaction ? query.for("share") : query);
  if (authorized === undefined) {
    throw new OrganizationMailSendError(
      "This agent cannot send from this inbox.",
      403
    );
  }
  return authorized.domainId;
};

const authorizeHumanSender = async (
  input: SenderAuthorization,
  address: string,
  hosted: boolean,
  transaction?: DatabaseTransaction
) => {
  const database = transaction ?? db;
  const reservationQuery = database
    .select({
      active: sql<boolean>`${activeInbox}`,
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
  if (reservation !== undefined || hosted) {
    if (
      reservation === undefined ||
      input.mailboxId === undefined ||
      !reservation.active ||
      reservation.mailboxId !== input.mailboxId ||
      reservation.address !== address ||
      reservation.organizationId !== input.organizationId ||
      hosted !== (reservation.domainId === null)
    ) {
      throw new OrganizationMailSendError(
        "This agent inbox cannot send mail.",
        403
      );
    }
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
  }
  return reservation?.domainId;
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
  if (!isMailDomainAllowed(domain)) {
    throw new OrganizationMailSendError(
      "Staging can only send from staging.quieter.email and its subdomains.",
      403
    );
  }
  const hosted = domain === AGENT_INBOX_DOMAIN;
  if (hosted && serverEnv.QUIETER_AGENT_INBOXES_ENABLED !== true) {
    throw new OrganizationMailSendError(
      "This agent inbox cannot send mail.",
      403
    );
  }
  const domainId =
    input.agentCredentialId === undefined
      ? await authorizeHumanSender(input, address, hosted, transaction)
      : await authorizeAgentSender(
          input,
          input.agentCredentialId,
          address,
          hosted,
          transaction
        );
  if (hosted) {
    return domain;
  }
  const database = transaction ?? db;
  const domainQuery = database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.organizationId, input.organizationId),
        eq(mailDomain.domain, domain),
        domainId
          ? and(
              eq(mailDomain.id, domainId),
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

import { db } from "@quieter/database/client";
import { outboundMailDomainReady } from "@quieter/database/mail-domain-state";
import { mailDomain } from "@quieter/database/schema";
import { parseSendSender } from "@quieter/mail/send";
import { and, eq } from "drizzle-orm";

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

const getSenderDomain = (sender: string) => {
  const domain = parseSendSender(sender)?.address.split("@").at(1);

  if (!domain) {
    throw new OrganizationMailSendError(
      "Sender must be an email address.",
      400
    );
  }

  return domain;
};

export const assertOrganizationOwnsVerifiedSenderDomain = async (input: {
  organizationId: string;
  sender: string;
}) => {
  const domain = getSenderDomain(input.sender);
  const [ownedDomain] = await db
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.organizationId, input.organizationId),
        eq(mailDomain.domain, domain),
        outboundMailDomainReady
      )
    )
    .limit(1);

  if (ownedDomain === undefined) {
    throw new OrganizationMailSendError(
      "Sender domain is not verified for this team.",
      403,
      { code: "sender_domain_unverified" }
    );
  }

  return domain;
};

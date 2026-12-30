import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { mailDomain } from "@quieter/database/schema";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { isMailDomainAllowed } from "@quieter/mail/staging-recipients";
import { and, eq, isNotNull, or, sql } from "drizzle-orm";

/** The identity and routing rules are shared by every pending claim. */
export const lockMailDomain = async (
  domain: string,
  database: DatabaseTransaction
) => {
  await database.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${domain}, 0))`
  );
};

export const withMailDomainLock = async <Result>(
  domain: string,
  run: (database: DatabaseTransaction) => Promise<Result>
) =>
  await db.transaction(async (database) => {
    await lockMailDomain(domain, database);
    return await run(database);
  });

export const assertCustomerMailDomain = (domain: string) => {
  if (!isMailDomainAllowed(domain)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Staging can only use staging.quieter.email and its subdomains.",
    });
  }
  if (
    domain === AGENT_INBOX_DOMAIN ||
    domain.endsWith(`.${AGENT_INBOX_DOMAIN}`)
  ) {
    throw new ORPCError("CONFLICT", {
      message: "This domain is reserved for agent inboxes.",
    });
  }
};

export const assertMailDomainOwnerAvailable = async (input: {
  database: DatabaseTransaction;
  domain: string;
  organizationId: string;
}) => {
  assertCustomerMailDomain(input.domain);
  const [owner] = await input.database
    .select({ organizationId: mailDomain.organizationId })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.domain, input.domain),
        or(
          isNotNull(mailDomain.ownershipVerifiedAt),
          eq(mailDomain.status, "verified")
        )
      )
    )
    .limit(1);
  if (owner !== undefined && owner.organizationId !== input.organizationId) {
    throw new ORPCError("CONFLICT", {
      message: "This domain is already verified by another team.",
    });
  }
};

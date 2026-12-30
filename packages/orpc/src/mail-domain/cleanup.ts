import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  activeMailDomainReceiptRoute,
  establishedMailDomainOwnership,
} from "@quieter/database/mail-domain-state";
import { mailDomain, mailDomainCleanup } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { isMailDomainAllowed } from "@quieter/mail/staging-recipients";
import { reportError } from "@quieter/observability";
import { and, eq, lte, ne } from "drizzle-orm";

import { isInboundMailPaused } from "./inbound-pause-state";
import { withMailDomainLock } from "./ownership";
import {
  deleteMailDomainAwsResources,
  deleteMailDomainReceiptRule,
  ensureReceiptRule,
} from "./service";

const isManagedElsewhere = (domain: string) =>
  !isMailDomainAllowed(domain) ||
  domain === AGENT_INBOX_DOMAIN ||
  domain.endsWith(`.${AGENT_INBOX_DOMAIN}`);

export const cleanupRemovedMailDomain = async (input: {
  database: DatabaseTransaction;
  domain: string;
  removedOwner: boolean;
  removingClaimId?: string;
}) => {
  if (isManagedElsewhere(input.domain)) {
    return true;
  }
  const activeClaims = and(
    eq(mailDomain.domain, input.domain),
    input.removingClaimId === undefined
      ? undefined
      : ne(mailDomain.id, input.removingClaimId)
  );
  const [remainingOwner] = await input.database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(and(activeClaims, establishedMailDomainOwnership))
    .limit(1);
  if (remainingOwner !== undefined) {
    return true;
  }
  const [remainingClaim] = await input.database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(activeClaims)
    .limit(1);
  if (remainingClaim === undefined) {
    return await deleteMailDomainAwsResources(input.domain);
  }
  return (
    !input.removedOwner || (await deleteMailDomainReceiptRule(input.domain))
  );
};

/** Incoming mail for a domain follows its owner, or ends with the last claim. */
const syncMailDomain = async (input: {
  database: DatabaseTransaction;
  domain: string;
  removedOwner: boolean;
}) => {
  if (isManagedElsewhere(input.domain)) {
    return true;
  }
  const [receiver] = await input.database
    .select({ organizationId: mailDomain.organizationId })
    .from(mailDomain)
    .where(
      and(eq(mailDomain.domain, input.domain), activeMailDomainReceiptRoute)
    )
    .limit(1);
  if (receiver === undefined) {
    return await cleanupRemovedMailDomain(input);
  }
  if (await isInboundMailPaused(receiver.organizationId, input.database)) {
    return await deleteMailDomainReceiptRule(input.domain);
  }
  try {
    await ensureReceiptRule(input.domain);
    return true;
  } catch (error) {
    reportError(error, { operation: "mail-domain:receipt-rule" });
    return false;
  }
};

export const drainMailDomainCleanup = async () => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return;
  }
  const now = new Date();
  const due = lte(mailDomainCleanup.notBefore, now);
  const pending = await db
    .select({ domain: mailDomainCleanup.domain })
    .from(mailDomainCleanup)
    .where(due)
    .orderBy(mailDomainCleanup.notBefore)
    // The provider allows one change per second, and the job has two minutes.
    .limit(40);
  let failed = 0;
  for (const { domain } of pending) {
    const cleaned = await withMailDomainLock(domain, async (database) => {
      const current = and(eq(mailDomainCleanup.domain, domain), due);
      const [job] = await database
        .select()
        .from(mailDomainCleanup)
        .where(current)
        .for("update");
      if (job === undefined) {
        return true;
      }
      if (
        await syncMailDomain({
          database,
          domain,
          removedOwner: job.removedOwner,
        })
      ) {
        await database.delete(mailDomainCleanup).where(current);
        return true;
      }
      await database
        .update(mailDomainCleanup)
        .set({ notBefore: new Date(now.getTime() + 5 * 60_000) })
        .where(current);
      return false;
    });
    if (!cleaned) {
      failed += 1;
    }
  }
  if (failed > 0) {
    throw new Error(
      `Provider cleanup failed for ${failed} mail domains. Cleanup will retry.`
    );
  }
};

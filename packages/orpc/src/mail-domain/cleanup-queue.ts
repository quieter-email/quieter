import type { DatabaseTransaction } from "@quieter/database/client";
import { mailDomainCleanup } from "@quieter/database/schema";

/**
 * Asks the cleanup job to bring the provider's routes in line with the stored
 * state. Only that job and the web app may change them.
 */
export const requestMailDomainCleanup = async (
  domains: string[],
  transaction: DatabaseTransaction
) => {
  if (domains.length === 0) {
    return;
  }
  const notBefore = new Date();
  await transaction
    .insert(mailDomainCleanup)
    .values(
      domains.map((domain) => ({ domain, notBefore, removedOwner: false }))
    )
    .onConflictDoUpdate({
      set: { notBefore },
      target: mailDomainCleanup.domain,
    });
};

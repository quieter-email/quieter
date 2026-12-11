import { sql } from "drizzle-orm";

import type { DatabaseTransaction } from "./client";

export const lockOrganizationMailboxAccess = async (
  transaction: Pick<DatabaseTransaction, "execute">,
  organizationId: string,
  mode: "exclusive" | "shared" = "exclusive"
) => {
  const key = JSON.stringify(["organization-mailbox-access", organizationId]);
  await transaction.execute(
    mode === "shared"
      ? sql`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`
      : sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  );
};

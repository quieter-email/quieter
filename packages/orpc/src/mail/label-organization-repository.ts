import type { DatabaseTransaction } from "@quieter/database/client";
import { mailboxLabelOrganization } from "@quieter/database/schema";
import { eq, sql } from "drizzle-orm";

export const lockMailboxLabelOrganization = async (
  tx: DatabaseTransaction,
  mailboxId: string
) => {
  // Label validation and deletion must serialize even before an organizer row exists.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["mailbox-label-organization", mailboxId])}, 0))`
  );
};

export const pruneMailboxLabelOrganization = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  keepLabelId: (labelId: string) => boolean
) => {
  const scope = eq(mailboxLabelOrganization.mailboxId, mailboxId);
  const [record] = await tx
    .select({ organization: mailboxLabelOrganization.organization })
    .from(mailboxLabelOrganization)
    .where(scope)
    .for("update");
  if (record === undefined) {
    return false;
  }
  const { organization } = record;
  const groupEntries = Object.entries(organization.labelGroups);
  const remainingGroupEntries = groupEntries.filter(([id]) => keepLabelId(id));
  const labelOrder = organization.labelOrder?.filter(keepLabelId);
  if (
    remainingGroupEntries.length !== groupEntries.length ||
    labelOrder?.length !== organization.labelOrder?.length
  ) {
    await tx
      .update(mailboxLabelOrganization)
      .set({
        organization: {
          ...organization,
          labelGroups: Object.fromEntries(remainingGroupEntries),
          labelOrder,
        },
      })
      .where(scope);
    return true;
  }
  return false;
};

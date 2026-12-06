import type { DatabaseExecutor } from "@quieter/database/client";
import { mailbox, organization, user } from "@quieter/database/schema";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export const mailboxAllowsImportance = (mailboxId: AnyPgColumn | string) =>
  sql`not exists (
    select 1
    from ${mailbox} importance_mailbox
    left join ${organization} importance_org on importance_org.id = importance_mailbox."organizationId"
    inner join ${user} importance_owner on importance_owner.id = coalesce(
      importance_mailbox."ownerUserId",
      importance_mailbox."managedOwnerUserId",
      importance_org."billingOwnerUserId"
    )
    where importance_mailbox.id = ${mailboxId}
      and importance_owner."importantMailEnabled" = false
  )`;

export const isMailboxImportanceEnabled = async (
  database: DatabaseExecutor,
  mailboxId: string
) => {
  const [preference] = await database.execute<{ enabled: boolean }>(
    sql`select ${mailboxAllowsImportance(mailboxId)} as enabled`
  );
  return preference?.enabled;
};

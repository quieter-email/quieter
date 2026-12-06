import type { DatabaseExecutor } from "@quieter/database/client";
import { mailboxAutomationSettings } from "@quieter/database/schema";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export const mailboxAllowsImportance = (mailboxId: AnyPgColumn | string) =>
  sql`not exists (
    select 1
    from ${mailboxAutomationSettings}
    where ${mailboxAutomationSettings.mailboxId} = ${mailboxId}
      and not ${mailboxAutomationSettings.importantMailEnabled}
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

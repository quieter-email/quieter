import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  organizationMailboxPreferences,
} from "@quieter/database/schema";
import { eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  effectiveMailboxPreference,
  mailboxAutomationPreferenceDefaultsJoin,
} from "./preference-values";

const importancePreferences = new QueryBuilder()
  .select({
    enabled: effectiveMailboxPreference("importantMailEnabled").as("enabled"),
    id: mailbox.id,
  })
  .from(mailbox)
  .leftJoin(
    mailboxAutomationSettings,
    eq(mailboxAutomationSettings.mailboxId, mailbox.id)
  )
  .leftJoin(
    organizationMailboxPreferences,
    mailboxAutomationPreferenceDefaultsJoin
  )
  .as("importance_preferences");

export const mailboxAllowsImportance = (mailboxId: AnyPgColumn | string) =>
  sql`not exists (
    select 1
    from ${importancePreferences}
    where ${importancePreferences.id} = ${mailboxId}
      and not ${importancePreferences.enabled}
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

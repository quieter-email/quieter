import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  organizationMailboxPreferences,
} from "@quieter/database/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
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
    organizationId: organizationMailboxPreferences.organizationId,
    override: mailboxAutomationSettings.importantMailEnabled,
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

export const enqueueImportanceBackfill = async (
  database: DatabaseExecutor,
  scope: { mailboxId: string } | { organizationId: string }
) => {
  const { enabled, id, organizationId, override } = importancePreferences;
  const selected =
    "mailboxId" in scope
      ? eq(id, scope.mailboxId)
      : and(eq(organizationId, scope.organizationId), isNull(override));
  await database.execute(sql`
    select public.mail_maintenance_enqueue(
      'importance-backfill',
      extract(epoch from statement_timestamp()) * 1000,
      ${id}
    )
    from ${importancePreferences}
    where ${enabled} and ${selected}
  `);
};

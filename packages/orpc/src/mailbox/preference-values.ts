import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  member,
  organizationMailboxPreferences,
  personalGmailOwnership as ownership,
} from "@quieter/database/schema";
import { and, eq, exists, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";

export const mailboxPreferenceKeySchema = z.enum([
  "autoLabelEnabled",
  "importantMailEnabled",
  "includeApiSentMessages",
  "verificationCodeExtraction",
]);

export const mailboxAutomationPreferenceKeySchema =
  mailboxPreferenceKeySchema.exclude(["includeApiSentMessages"]);

export type MailboxPreferenceKey = z.infer<typeof mailboxPreferenceKeySchema>;
export type MailboxAutomationPreferenceKey = z.infer<
  typeof mailboxAutomationPreferenceKeySchema
>;

export const mailboxPreferenceOverrides = {
  autoLabelEnabled: sql<boolean | null>`coalesce(
    ${mailboxAutomationSettings.autoLabelOverride},
    nullif(${mailboxAutomationSettings.autoLabelEnabled}, false)
  )`,
  importantMailEnabled: sql<
    boolean | null
  >`${mailboxAutomationSettings.importantMailEnabled}`,
  includeApiSentMessages: sql<boolean | null>`coalesce(
    ${mailbox.includeApiSentMessagesOverride},
    nullif(${mailbox.includeApiSentMessages}, false)
  )`,
  verificationCodeExtraction: sql<boolean | null>`coalesce(
      ${mailboxAutomationSettings.verificationCodeExtractionOverride},
      nullif(${mailboxAutomationSettings.verificationCodeExtraction}, false)
    )`,
};

export const managedMailboxPreferenceDefaultsJoin = and(
  eq(mailbox.provider, "managed"),
  eq(organizationMailboxPreferences.organizationId, mailbox.organizationId)
);

// Gmail inherits only from the team that funds it, and only while its owner is
// still a member, matching how Gmail capacity is counted.
export const mailboxAutomationPreferenceDefaultsJoin = and(
  eq(organizationMailboxPreferences.organizationId, mailbox.organizationId),
  or(
    eq(mailbox.provider, "managed"),
    and(
      eq(mailbox.provider, "gmail"),
      exists(
        new QueryBuilder()
          .select({ id: member.id })
          .from(member)
          .where(
            and(
              eq(member.organizationId, mailbox.organizationId),
              eq(member.userId, mailbox.ownerUserId)
            )
          )
      )
    )
  )
);

export const organizationMailboxPreferenceDefaults = {
  autoLabelEnabled: sql<boolean>`coalesce(${organizationMailboxPreferences.autoLabelEnabled}, false)`,
  importantMailEnabled: sql<boolean>`coalesce(${organizationMailboxPreferences.importantMailEnabled}, true)`,
  includeApiSentMessages: sql<boolean>`coalesce(${organizationMailboxPreferences.includeApiSentMessages}, false)`,
  verificationCodeExtraction: sql<boolean>`coalesce(${organizationMailboxPreferences.verificationCodeExtraction}, false)`,
};

export const effectiveMailboxPreference = (key: MailboxPreferenceKey) => {
  const live = sql<boolean>`coalesce(${mailboxPreferenceOverrides[key]}, ${organizationMailboxPreferenceDefaults[key]})`;
  if (key === "includeApiSentMessages") {
    return live;
  }
  // Team defaults and membership can change independently of the mailbox lock.
  // During personal staging they can narrow the reviewed scope, never expand it.
  return sql<boolean>`(${live} and not exists (
    select 1 from ${ownership}
    where ${ownership.mailboxId} = ${mailbox.id}
      and ${ownership.owner} = 'staging'
      and (${ownership.reviewedAutomation} @> jsonb_build_object(
        'epoch', ${ownership.epoch}, ${key}::text, true
      )) is not true
  ))`;
};

const preferenceRows = new QueryBuilder()
  .select({
    autoLabelEnabled:
      effectiveMailboxPreference("autoLabelEnabled").as("autoLabelEnabled"),
    id: mailbox.id,
    importantMailEnabled: effectiveMailboxPreference("importantMailEnabled").as(
      "importantMailEnabled"
    ),
    verificationCodeExtraction: effectiveMailboxPreference(
      "verificationCodeExtraction"
    ).as("verificationCodeExtraction"),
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
  .as("mailbox_preferences");

export const getMailboxAutomationPreferences = async (
  mailboxId: string,
  database: DatabaseExecutor
) => {
  const [settings] = await database
    .select({
      autoLabelEnabled: preferenceRows.autoLabelEnabled,
      importantMailEnabled: preferenceRows.importantMailEnabled,
      verificationCodeExtraction: preferenceRows.verificationCodeExtraction,
    })
    .from(preferenceRows)
    .where(eq(preferenceRows.id, mailboxId))
    .limit(1);
  return (
    settings ?? {
      autoLabelEnabled: false,
      importantMailEnabled: false,
      verificationCodeExtraction: false,
    }
  );
};

export const getEffectiveMailboxAutomationPreference = async (
  mailboxId: string,
  key: MailboxAutomationPreferenceKey,
  database: DatabaseExecutor = db
) => {
  const [settings] = await database
    .select({ enabled: preferenceRows[key] })
    .from(preferenceRows)
    .where(eq(preferenceRows.id, mailboxId))
    .limit(1);
  return settings?.enabled ?? false;
};

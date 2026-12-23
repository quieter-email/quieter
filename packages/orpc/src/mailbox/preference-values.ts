import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  member,
  organizationMailboxPreferences,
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

export const effectiveMailboxPreference = (key: MailboxPreferenceKey) =>
  sql<boolean>`coalesce(${mailboxPreferenceOverrides[key]}, ${organizationMailboxPreferenceDefaults[key]})`;

export const getEffectiveMailboxAutomationPreference = async (
  mailboxId: string,
  key: MailboxAutomationPreferenceKey,
  database: DatabaseExecutor = db
) => {
  const [settings] = await database
    .select({ enabled: effectiveMailboxPreference(key) })
    .from(mailbox)
    .leftJoin(
      mailboxAutomationSettings,
      eq(mailboxAutomationSettings.mailboxId, mailbox.id)
    )
    .leftJoin(
      organizationMailboxPreferences,
      mailboxAutomationPreferenceDefaultsJoin
    )
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  return settings?.enabled ?? false;
};

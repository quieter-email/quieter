import { db } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  organizationMailboxPreferences,
} from "@quieter/database/schema";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

export const mailboxPreferenceKeySchema = z.enum([
  "autoLabelEnabled",
  "includeApiSentMessages",
  "verificationCodeExtraction",
]);

export type MailboxPreferenceKey = z.infer<typeof mailboxPreferenceKeySchema>;
export type MailboxAutomationPreferenceKey = Exclude<
  MailboxPreferenceKey,
  "includeApiSentMessages"
>;

export const mailboxPreferenceOverrides = {
  autoLabelEnabled: sql<boolean | null>`coalesce(
    ${mailboxAutomationSettings.autoLabelOverride},
    nullif(${mailboxAutomationSettings.autoLabelEnabled}, false)
  )`,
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

export const organizationMailboxPreferenceDefaults = {
  autoLabelEnabled: sql<boolean>`coalesce(${organizationMailboxPreferences.autoLabelEnabled}, false)`,
  includeApiSentMessages: sql<boolean>`coalesce(${organizationMailboxPreferences.includeApiSentMessages}, false)`,
  verificationCodeExtraction: sql<boolean>`coalesce(${organizationMailboxPreferences.verificationCodeExtraction}, false)`,
};

export const effectiveMailboxPreference = (key: MailboxPreferenceKey) =>
  sql<boolean>`coalesce(${mailboxPreferenceOverrides[key]}, ${organizationMailboxPreferenceDefaults[key]})`;

export const getEffectiveMailboxAutomationPreference = async (
  mailboxId: string,
  key: MailboxAutomationPreferenceKey
) => {
  const [settings] = await db
    .select({ enabled: effectiveMailboxPreference(key) })
    .from(mailbox)
    .leftJoin(
      mailboxAutomationSettings,
      eq(mailboxAutomationSettings.mailboxId, mailbox.id)
    )
    .leftJoin(
      organizationMailboxPreferences,
      managedMailboxPreferenceDefaultsJoin
    )
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  return settings?.enabled ?? false;
};

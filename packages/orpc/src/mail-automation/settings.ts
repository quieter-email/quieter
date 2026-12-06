import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  mailbox,
  mailboxAutomationSettings,
  organizationMailboxPreferences,
} from "@quieter/database/schema";
import { and, eq } from "drizzle-orm";

import { assertOwnedGmailMailbox } from "../mailbox/access";
import type { MailboxAutomationPreferenceKey } from "../mailbox/preference-values";
import {
  getEffectiveMailboxAutomationPreference,
  mailboxAutomationPreferenceDefaultsJoin,
  mailboxPreferenceOverrides,
  organizationMailboxPreferenceDefaults,
} from "../mailbox/preference-values";
import {
  setManagedMailboxPreference,
  upsertMailboxAutomationPreference,
} from "../mailbox/preference-writes";
import { assertAccessibleMailbox } from "../mailbox/service";

export const getMailboxVerificationCodeExtraction = async (
  mailboxId: string
) => ({
  enabled: await getEffectiveMailboxAutomationPreference(
    mailboxId,
    "verificationCodeExtraction"
  ),
});

const setMailboxAutomationPreference = async (input: {
  enabled: boolean;
  key: MailboxAutomationPreferenceKey;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  await (selectedMailbox.provider === "managed"
    ? setManagedMailboxPreference(input)
    : upsertMailboxAutomationPreference(input));
  return { enabled: input.enabled, mailboxId: input.mailboxId };
};

export const setMailboxVerificationCodeExtraction = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const { enabled } = await setMailboxAutomationPreference({
    ...input,
    key: "verificationCodeExtraction",
  });
  return { enabled };
};

export const setMailboxAutoLabeling = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) =>
  await setMailboxAutomationPreference({ ...input, key: "autoLabelEnabled" });

export const getGmailMailboxPreferences = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const [preferences] = await db
    .select({
      defaults: {
        autoLabelEnabled:
          organizationMailboxPreferenceDefaults.autoLabelEnabled,
        importantMailEnabled:
          organizationMailboxPreferenceDefaults.importantMailEnabled,
        verificationCodeExtraction:
          organizationMailboxPreferenceDefaults.verificationCodeExtraction,
      },
      overrides: {
        autoLabelEnabled: mailboxPreferenceOverrides.autoLabelEnabled,
        importantMailEnabled: mailboxPreferenceOverrides.importantMailEnabled,
        verificationCodeExtraction:
          mailboxPreferenceOverrides.verificationCodeExtraction,
      },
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
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.ownerUserId, input.userId),
        eq(mailbox.provider, "gmail")
      )
    )
    .limit(1);
  if (preferences === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  return preferences;
};

export const setGmailMailboxPreference = async (input: {
  enabled: boolean | null;
  key: MailboxAutomationPreferenceKey;
  mailboxId: string;
  userId: string;
}) => {
  await assertOwnedGmailMailbox(input);
  if (input.key === "importantMailEnabled") {
    await db.transaction(async (tx) => {
      await upsertMailboxAutomationPreference(input, tx);
    });
  } else {
    await upsertMailboxAutomationPreference(input);
  }
  return { enabled: input.enabled, key: input.key, mailboxId: input.mailboxId };
};

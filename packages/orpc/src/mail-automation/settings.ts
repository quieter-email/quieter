import { db } from "@quieter/database/client";
import { gmailAutoLabelSettings } from "@quieter/database/schema";

import { getEffectiveMailboxAutomationPreference } from "../mailbox/preference-values";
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

export const setMailboxVerificationCodeExtraction = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await assertAccessibleMailbox(input);
  if (selectedMailbox.provider === "managed") {
    await setManagedMailboxPreference({
      ...input,
      key: "verificationCodeExtraction",
    });
  } else {
    await upsertMailboxAutomationPreference({
      enabled: input.enabled,
      key: "verificationCodeExtraction",
      mailboxId: input.mailboxId,
      provider: "gmail",
    });
  }
  return { enabled: input.enabled };
};

export const setMailboxAutoLabeling = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });

  if (selectedMailbox.provider === "managed") {
    await setManagedMailboxPreference({ ...input, key: "autoLabelEnabled" });
  } else {
    await upsertMailboxAutomationPreference({
      enabled: input.enabled,
      key: "autoLabelEnabled",
      mailboxId: input.mailboxId,
      provider: "gmail",
    });
  }

  if (selectedMailbox.provider === "gmail") {
    const now = new Date();
    await db
      .insert(gmailAutoLabelSettings)
      .values({
        createdAt: now,
        enabled: input.enabled,
        mailboxId: input.mailboxId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: { enabled: input.enabled, updatedAt: now },
        target: gmailAutoLabelSettings.mailboxId,
      });
  }

  return { enabled: input.enabled, mailboxId: input.mailboxId };
};

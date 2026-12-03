import { db } from "@quieter/database/client";
import {
  gmailAutoLabelSettings,
  mailboxAutomationSettings,
} from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import {
  assertAccessibleMailbox,
  getAuthorizedManagedMailbox,
} from "../mailbox/service";

export const getMailboxVerificationCodeExtraction = async (
  mailboxId: string
) => {
  const [settings] = await db
    .select({ enabled: mailboxAutomationSettings.verificationCodeExtraction })
    .from(mailboxAutomationSettings)
    .where(eq(mailboxAutomationSettings.mailboxId, mailboxId))
    .limit(1);
  return { enabled: settings?.enabled ?? false };
};

export const setMailboxVerificationCodeExtraction = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await assertAccessibleMailbox(input);
  if (selectedMailbox.provider === "managed") {
    await getAuthorizedManagedMailbox({ ...input, requiredRoles: ["manager"] });
  }
  const now = new Date();
  await db
    .insert(mailboxAutomationSettings)
    .values({
      createdAt: now,
      mailboxId: input.mailboxId,
      updatedAt: now,
      verificationCodeExtraction: input.enabled,
    })
    .onConflictDoUpdate({
      set: { updatedAt: now, verificationCodeExtraction: input.enabled },
      target: mailboxAutomationSettings.mailboxId,
    });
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
    await getAuthorizedManagedMailbox({
      mailboxId: input.mailboxId,
      requiredRoles: ["manager"],
      userId: input.userId,
    });
  }

  const now = new Date();
  await db
    .insert(mailboxAutomationSettings)
    .values({
      autoLabelEnabled: input.enabled,
      createdAt: now,
      mailboxId: input.mailboxId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      set: { autoLabelEnabled: input.enabled, updatedAt: now },
      target: mailboxAutomationSettings.mailboxId,
    });

  if (selectedMailbox.provider === "gmail") {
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

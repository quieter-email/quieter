import { db } from "@quieter/database/client";
import { mailbox, mailboxAutomationSettings } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { getAuthorizedManagedMailbox } from "./access";
import type {
  MailboxAutomationPreferenceKey,
  MailboxPreferenceKey,
} from "./preference-values";

export const upsertMailboxAutomationPreference = async (
  input: {
    key: MailboxAutomationPreferenceKey;
    mailboxId: string;
  } & (
    | { enabled: boolean; provider: "gmail" }
    | { enabled: boolean | null; provider: "managed" }
  ),
  database: Pick<typeof db, "insert"> = db
) => {
  const now = new Date();
  const overrideKey =
    input.key === "autoLabelEnabled"
      ? "autoLabelOverride"
      : "verificationCodeExtractionOverride";
  const preference = {
    [input.key]: input.enabled ?? false,
    ...(input.provider === "managed" ? { [overrideKey]: input.enabled } : {}),
  };
  await database
    .insert(mailboxAutomationSettings)
    .values({
      ...preference,
      createdAt: now,
      mailboxId: input.mailboxId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      set: { ...preference, updatedAt: now },
      target: mailboxAutomationSettings.mailboxId,
    });
};

export const setManagedMailboxPreference = async (input: {
  enabled: boolean | null;
  key: MailboxPreferenceKey;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const authorized = await getAuthorizedManagedMailbox(
      {
        mailboxId: input.mailboxId,
        requiredRoles: ["manager"],
        userId: input.userId,
      },
      tx
    );
    if (input.key === "includeApiSentMessages") {
      await tx
        .update(mailbox)
        .set({
          includeApiSentMessages: input.enabled ?? false,
          includeApiSentMessagesOverride: input.enabled,
          updatedAt: new Date(),
        })
        .where(eq(mailbox.id, authorized.id));
    } else {
      await upsertMailboxAutomationPreference(
        {
          enabled: input.enabled,
          key: input.key,
          mailboxId: authorized.id,
          provider: "managed",
        },
        tx
      );
    }

    return { enabled: input.enabled, key: input.key, mailboxId: authorized.id };
  });

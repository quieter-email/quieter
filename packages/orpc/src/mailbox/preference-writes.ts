import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailbox, mailboxAutomationSettings } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { listMailUpdateRecipients } from "../mail-updates";
import { getAuthorizedManagedMailbox } from "./access";
import type {
  MailboxAutomationPreferenceKey,
  MailboxPreferenceKey,
} from "./preference-values";

export const upsertMailboxAutomationPreference = async (
  input: {
    enabled: boolean | null;
    key: MailboxAutomationPreferenceKey;
    mailboxId: string;
  },
  database: Pick<typeof db, "insert"> = db
) => {
  const now = new Date();
  const overrideKey =
    input.key === "autoLabelEnabled"
      ? "autoLabelOverride"
      : "verificationCodeExtractionOverride";
  const preference = {
    [input.key]: input.enabled ?? false,
    [overrideKey]: input.enabled,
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
        },
        tx
      );
    }

    return { enabled: input.enabled, key: input.key, mailboxId: authorized.id };
  });

export const setMailboxImportantMail = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    const [selected] = await tx
      .select({ ownerUserId: mailbox.ownerUserId, provider: mailbox.provider })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    if (selected?.provider === "managed") {
      await getAuthorizedManagedMailbox(
        {
          mailboxId: input.mailboxId,
          requiredRoles: ["manager"],
          userId: input.userId,
        },
        tx
      );
    } else if (
      selected?.provider !== "gmail" ||
      selected.ownerUserId !== input.userId
    ) {
      throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
    }

    const now = new Date();
    const settings = { importantMailEnabled: input.enabled, updatedAt: now };
    await tx
      .insert(mailboxAutomationSettings)
      .values({ ...settings, createdAt: now, mailboxId: input.mailboxId })
      .onConflictDoUpdate({
        set: settings,
        target: mailboxAutomationSettings.mailboxId,
      });

    return {
      affectedUserIds: await listMailUpdateRecipients(input.mailboxId, tx),
      enabled: input.enabled,
      mailboxId: input.mailboxId,
    };
  });

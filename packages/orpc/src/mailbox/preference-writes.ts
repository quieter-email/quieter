import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { agentMailbox } from "@quieter/database/mailbox-ownership";
import { mailbox, mailboxAutomationSettings } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { getAuthorizedManagedMailbox } from "./access";
import { enqueueImportanceBackfill } from "./importance-preference";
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
  database: DatabaseExecutor = db
) => {
  const now = new Date();
  const preference =
    input.key === "importantMailEnabled"
      ? { importantMailEnabled: input.enabled }
      : {
          [input.key]: input.enabled ?? false,
          [input.key === "autoLabelEnabled"
            ? "autoLabelOverride"
            : "verificationCodeExtractionOverride"]: input.enabled,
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
  if (input.key === "importantMailEnabled" && input.enabled !== false) {
    await enqueueImportanceBackfill(database, { mailboxId: input.mailboxId });
  }
};

export const setManagedMailboxPreference = async (input: {
  enabled: boolean | null;
  key: MailboxPreferenceKey;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ agentMailbox })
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
      if (locked?.agentMailbox && input.enabled !== false) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Agent inboxes cannot import team API messages.",
        });
      }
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

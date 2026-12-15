import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { mailWebhook, mailWebhookDelivery } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, lte } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";

export const enqueueMailWebhooks = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; messageId: string; receivedAt: Date }
) => {
  const local = serverEnv.QUIETER_DEPLOYMENT_ENV === "local";
  if (local) {
    if (serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture") {
      return;
    }
    assertLocalMailApiFixtureDatabase();
  }
  const now = new Date();
  const age = now.getTime() - input.receivedAt.getTime();
  if (!Number.isFinite(age) || age < -60_000 || age > 86_400_000) {
    return;
  }
  const hooks = await tx
    .select({ id: mailWebhook.id })
    .from(mailWebhook)
    .where(
      and(
        eq(mailWebhook.mailboxId, input.mailboxId),
        lte(mailWebhook.createdAt, input.receivedAt)
      )
    )
    .for("key share");
  if (!hooks.length) {
    return;
  }
  const queued = await tx
    .insert(mailWebhookDelivery)
    .values(
      hooks.map(({ id }) => ({
        createdAt: now,
        dueAt: now,
        messageId: input.messageId,
        webhookId: id,
      }))
    )
    .onConflictDoNothing()
    .returning({ webhookId: mailWebhookDelivery.webhookId });
  if (!local) {
    for (const { webhookId } of queued) {
      await enqueueMailDispatch(tx, {
        kind: "maintenance",
        scopeKey: webhookId,
        task: "mail-webhooks",
      });
    }
  }
};

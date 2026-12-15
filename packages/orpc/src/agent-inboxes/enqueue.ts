import { randomUUID } from "node:crypto";

import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  agentWebhookDelivery,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, sql } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { activeCredential, activeInbox } from "./access";

const pendingPerSubscription = 100;

export const enqueueAgentWebhook = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; messageId: string }
) => {
  const local = serverEnv.QUIETER_DEPLOYMENT_ENV === "local";
  if (local) {
    if (serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture") {
      return;
    }
    assertLocalMailApiFixtureDatabase();
  }
  // Serialize admission per subscription, including concurrent inbound receipts.
  const [subscription] = await tx
    .select({ id: agentWebhook.id })
    .from(agentWebhook)
    .innerJoin(
      agentCredential,
      eq(agentCredential.id, agentWebhook.credentialId)
    )
    .innerJoin(
      agentInbox,
      and(
        eq(agentInbox.mailboxId, agentWebhook.mailboxId),
        eq(agentInbox.credentialId, agentWebhook.credentialId)
      )
    )
    .where(
      and(
        eq(agentWebhook.mailboxId, input.mailboxId),
        activeCredential,
        activeInbox
      )
    )
    .for("update", { of: agentWebhook });
  if (subscription === undefined) {
    return;
  }
  const [full] = await tx
    .select({ id: agentWebhookDelivery.id })
    .from(agentWebhookDelivery)
    .where(eq(agentWebhookDelivery.webhookId, subscription.id))
    .offset(pendingPerSubscription - 1)
    .limit(1);
  if (full !== undefined) {
    const [updated] = await tx
      .update(agentWebhook)
      .set({
        skippedEvents: sql`coalesce(${agentWebhook.skippedEvents}, 0) + 1`,
      })
      .where(eq(agentWebhook.id, subscription.id))
      .returning({ skippedEvents: agentWebhook.skippedEvents });
    if (updated?.skippedEvents === 1) {
      reportError(
        new Error("Agent webhook backlog full. Notification skipped."),
        {
          operation: "agent-webhook-enqueue",
        }
      );
    }
    return;
  }
  await tx.insert(agentWebhookDelivery).values({
    dueAt: new Date(),
    id: randomUUID(),
    messageId: input.messageId,
    webhookId: subscription.id,
  });
  if (local) {
    return;
  }
  await enqueueMailDispatch(tx, {
    kind: "maintenance",
    scopeKey: subscription.id,
    task: "agent-webhooks",
  });
};

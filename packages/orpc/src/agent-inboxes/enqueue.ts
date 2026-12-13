import { randomUUID } from "node:crypto";

import type { DatabaseTransaction } from "@quieter/database/client";
import {
  agentCredential,
  agentWebhook,
  agentWebhookDelivery,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { activeCredential } from "./access";

const pendingPerSubscription = 100;

export const enqueueAgentWebhook = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; messageId: string }
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return;
  }
  // Serialize admission per subscription, including concurrent inbound receipts.
  const [subscription] = await tx
    .select({ id: agentWebhook.id })
    .from(agentWebhook)
    .innerJoin(
      agentCredential,
      eq(agentCredential.id, agentWebhook.credentialId)
    )
    .where(and(eq(agentWebhook.mailboxId, input.mailboxId), activeCredential))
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
    reportError(
      new Error("Agent webhook backlog full. Notification skipped."),
      {
        operation: "agent-webhook-enqueue",
      }
    );
    return;
  }
  await tx.insert(agentWebhookDelivery).values({
    dueAt: new Date(),
    id: randomUUID(),
    messageId: input.messageId,
    webhookId: subscription.id,
  });
  await enqueueMailDispatch(tx, {
    kind: "maintenance",
    scopeKey: "global",
    task: "agent-webhooks",
  });
};

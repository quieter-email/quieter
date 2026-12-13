import { randomUUID } from "node:crypto";

import type { DatabaseTransaction } from "@quieter/database/client";
import { agentWebhook, agentWebhookDelivery } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";

export const enqueueAgentWebhook = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; messageId: string }
) => {
  const [subscription] = await tx
    .select({ id: agentWebhook.id })
    .from(agentWebhook)
    .where(eq(agentWebhook.mailboxId, input.mailboxId))
    .for("share");
  if (subscription === undefined) {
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

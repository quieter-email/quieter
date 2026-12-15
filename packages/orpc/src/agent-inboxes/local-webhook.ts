import { randomUUID } from "node:crypto";

import {
  assertLocalMailApiFixtureDatabase,
  db,
} from "@quieter/database/client";
import {
  agentWebhook,
  agentWebhookDelivery,
  managedMailMessage,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { eq } from "drizzle-orm";

import { enqueueAgentWebhook } from "./enqueue";
import { deliverAgentWebhooks } from "./webhooks";

export const runLocalAgentWebhook = async (
  mailboxId: string,
  status: 204 | 410 | 503
) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
    serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture"
  ) {
    throw new Error("Local webhook fixture is disabled.");
  }
  assertLocalMailApiFixtureDatabase();
  requireServerEnv("AGENT_WEBHOOK_ENCRYPTION_KEY");
  const webhookId = await db.transaction(async (tx) => {
    const [subscription] = await tx
      .select({ id: agentWebhook.id })
      .from(agentWebhook)
      .where(eq(agentWebhook.mailboxId, mailboxId))
      .for("update");
    if (subscription === undefined) {
      return null;
    }
    const [pending] = await tx
      .select({ id: agentWebhookDelivery.id })
      .from(agentWebhookDelivery)
      .where(eq(agentWebhookDelivery.webhookId, subscription.id))
      .limit(1);
    if (pending === undefined) {
      const messageId = randomUUID();
      const now = new Date();
      await tx.insert(managedMailMessage).values({
        bodyText: "Local webhook fixture",
        createdAt: now,
        direction: "inbound",
        from: "sender@mail-api.example.test",
        id: messageId,
        mailboxId,
        providerMessageId: messageId,
        sentAt: now,
        subject: "Local webhook fixture",
        threadId: messageId,
        updatedAt: now,
      });
      await enqueueAgentWebhook(tx, { mailboxId, messageId });
    }
    return subscription.id;
  });
  if (webhookId === null) {
    return { error: "Subscribe this local inbox first." };
  }
  const requests: {
    body: string;
    signature: string | null;
    timestamp: string | null;
  }[] = [];
  const { nextWakeAt } = await deliverAgentWebhooks(
    webhookId,
    async (request) => {
      requests.push({
        body: await request.text(),
        signature: request.headers.get("x-quieter-signature"),
        timestamp: request.headers.get("x-quieter-timestamp"),
      });
      return new Response(null, { status });
    }
  );
  return { nextWakeAt, requests };
};

import { randomUUID } from "node:crypto";

import {
  assertLocalMailApiFixtureDatabase,
  db,
} from "@quieter/database/client";
import {
  mcpEventDelivery,
  mcpEventSubscription,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { eq, inArray } from "drizzle-orm";

import { deliverMcpEvents } from "./delivery";
import { enqueueMcpNewMail } from "./enqueue";

export const runLocalMcpEvent = async (
  mailboxId: string,
  status: 204 | 410 | 503
) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
    serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture"
  ) {
    throw new Error("Local MCP event fixture is disabled.");
  }
  assertLocalMailApiFixtureDatabase();
  requireServerEnv("AGENT_WEBHOOK_ENCRYPTION_KEY");
  const targets = await db
    .select({ id: mcpEventSubscription.id })
    .from(mcpEventSubscription)
    .where(eq(mcpEventSubscription.mailboxId, mailboxId));
  if (!targets.length) {
    return { error: "Subscribe to this local mailbox first." };
  }
  const [pending] = await db
    .select({ id: mcpEventDelivery.id })
    .from(mcpEventDelivery)
    .where(
      inArray(
        mcpEventDelivery.subscriptionId,
        targets.map(({ id }) => id)
      )
    )
    .limit(1);
  if (pending === undefined) {
    await db.transaction(async (tx) => {
      await enqueueMcpNewMail(tx, {
        mailboxId,
        messageId: randomUUID(),
        receivedAt: new Date(),
        threadId: randomUUID(),
      });
    });
  }
  return await Promise.all(
    targets.map(async ({ id }) => {
      const requests: {
        body: string;
        signature: string | null;
        timestamp: string | null;
        routine: boolean;
      }[] = [];
      const { nextWakeAt } = await deliverMcpEvents(id, async (request) => {
        const routine = request.headers.has("authorization");
        requests.push({
          body: await request.text(),
          routine,
          signature: request.headers.get("webhook-signature"),
          timestamp: request.headers.get("webhook-timestamp"),
        });
        return new Response(null, {
          status: routine && status === 204 ? 200 : status,
        });
      });
      return { nextWakeAt, requests };
    })
  );
};

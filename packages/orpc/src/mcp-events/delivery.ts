import {
  assertLocalMailApiFixtureDatabase,
  db,
} from "@quieter/database/client";
import {
  mcpEventDelivery as delivery,
  mcpEventSubscription as subscription,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, desc, eq, exists, gt, inArray, lte, sql } from "drizzle-orm";

import { hasPublicWebhookTransport } from "../mail-webhooks/staging";
import { McpEventError } from "./error";
import { discardExpiredDeliveries, retentionMs } from "./retention";
import {
  loadAuthorizedMcpEndpoint,
  mcpEventName,
  mcpEventReceiver,
} from "./subscriptions";
import { sendMcpEvent } from "./transport";

type Receiver = (request: Request) => Promise<Response>;

const retryFirstOrder = [desc(delivery.attempts), delivery.dueAt, delivery.id];
const maxAttempts = 31;

const claimEvent = async (subscriptionId: string) =>
  await db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(subscription)
      .where(eq(subscription.id, subscriptionId))
      .for("update");
    if (target === undefined) {
      return null;
    }
    await discardExpiredDeliveries(tx, [subscriptionId]);
    const head = tx
      .select({ id: delivery.id })
      .from(delivery)
      .where(eq(delivery.subscriptionId, subscriptionId))
      .orderBy(...retryFirstOrder)
      .limit(1);
    const [event] = await tx
      .update(delivery)
      .set({
        attempts: sql`${delivery.attempts} + 1`,
        dueAt: new Date(Date.now() + 60_000),
      })
      .where(and(inArray(delivery.id, head), lte(delivery.dueAt, new Date())))
      .returning();
    if (event === undefined) {
      return null;
    }
    if (event.attempts > maxAttempts) {
      await tx.delete(delivery).where(eq(delivery.id, event.id));
      return null;
    }
    return { event, target };
  });

const deliverNextEvent = async (
  subscriptionId: string,
  receive: Receiver | undefined
) => {
  const claimed = await claimEvent(subscriptionId);
  if (!claimed) {
    return false;
  }
  const { event, target } = claimed;
  const lease = and(
    eq(delivery.id, event.id),
    eq(delivery.attempts, event.attempts),
    eq(delivery.dueAt, event.dueAt)
  );
  // Every renewal encrypts with a fresh IV, so an old response cannot cancel a renewed subscription.
  const activeClaim = and(
    eq(subscription.id, subscriptionId),
    eq(subscription.encryptedEndpoint, target.encryptedEndpoint),
    exists(db.select({ id: delivery.id }).from(delivery).where(lease))
  );
  let result: Awaited<ReturnType<typeof sendMcpEvent>>;
  try {
    const endpoint = await loadAuthorizedMcpEndpoint(target);
    const [current] = await db
      .select({ id: subscription.id })
      .from(subscription)
      .where(activeClaim);
    if (current === undefined || event.dueAt.getTime() <= Date.now()) {
      return false;
    }
    result =
      endpoint === null || (target.expiresAt && target.expiresAt <= new Date())
        ? "unsubscribe"
        : await sendMcpEvent(
            subscriptionId,
            endpoint,
            {
              cursor: null,
              data: {
                mailboxId: target.mailboxId,
                messageId: event.messageId,
                threadId: event.threadId,
              },
              eventId: event.id,
              name: mcpEventName,
              timestamp: event.receivedAt.toISOString(),
            },
            receive
          );
  } catch (error) {
    reportError(new Error("MCP event processing failed."), {
      operation: "mcp-event-delivery",
    });
    result = error instanceof McpEventError ? "discard" : "retry";
  }
  if (result === "unsubscribe") {
    await db.delete(subscription).where(activeClaim);
    return false;
  }
  if (result === "retry" && event.attempts < maxAttempts) {
    const delay = Math.min(60 * 60_000, 30_000 * 2 ** (event.attempts - 1));
    const discardAt =
      (event.queuedAt ?? event.receivedAt).getTime() + retentionMs;
    await db
      .update(delivery)
      .set({ dueAt: new Date(Math.min(discardAt, Date.now() + delay)) })
      .where(lease);
    return false;
  }
  if (result === "retry") {
    reportError(new Error("MCP event delivery exhausted retries."), {
      operation: "mcp-event-delivery",
    });
  }
  // Serialize the last removal with empty-to-nonempty queue checks in enqueue.
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ lastFailureAt: subscription.lastFailureAt })
      .from(subscription)
      .where(eq(subscription.id, subscriptionId))
      .for("update");
    if (result !== "delivered" || current?.lastFailureAt !== null) {
      await tx
        .update(subscription)
        .set({ lastFailureAt: result === "delivered" ? null : new Date() })
        .where(activeClaim);
    }
    await tx.delete(delivery).where(lease);
  });
  return result === "delivered";
};

const deliverPending = async (subscriptionId: string, receive?: Receiver) => {
  for (let sent = 0; sent < 5; sent += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stop draining on the first failure.
    if (!(await deliverNextEvent(subscriptionId, receive))) {
      break;
    }
  }
  const [next] = await db
    .select({ dueAt: delivery.dueAt })
    .from(delivery)
    .where(eq(delivery.subscriptionId, subscriptionId))
    .orderBy(...retryFirstOrder)
    .limit(1);
  return { nextWakeAt: next?.dueAt.getTime() ?? null };
};

export const deliverMcpEvents = async (
  subscriptionId: string,
  fixture?: Receiver
) => {
  if (fixture) {
    if (
      serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
      serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture"
    ) {
      throw new Error("Local MCP event fixture is disabled.");
    }
    assertLocalMailApiFixtureDatabase();
  }
  if (!serverEnv.AGENT_WEBHOOK_ENCRYPTION_KEY) {
    return { nextWakeAt: null };
  }
  const receive = fixture ?? mcpEventReceiver();
  if (!receive && !hasPublicWebhookTransport()) {
    return { nextWakeAt: null };
  }
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return await deliverPending(subscriptionId, receive);
  }
  const [target] = await db
    .select({ mailboxId: subscription.mailboxId })
    .from(subscription)
    .where(eq(subscription.id, subscriptionId));
  if (target === undefined) {
    return { nextWakeAt: null };
  }
  const { tryMailboxMaintenance } = await import("../personal-gmail/candidate");
  const result = await tryMailboxMaintenance(
    target.mailboxId,
    async () => await deliverPending(subscriptionId, receive)
  );
  return result ?? { nextWakeAt: Date.now() + 60_000 };
};

export const removeExpiredMcpEvents = async () => {
  const limit = 100;
  const expired = db
    .select({ id: subscription.id })
    .from(subscription)
    .where(lte(subscription.expiresAt, new Date()))
    .limit(limit)
    .for("update", { skipLocked: true });
  const removed = await db
    .delete(subscription)
    .where(inArray(subscription.id, expired))
    .returning({ id: subscription.id });
  return removed.length === limit;
};

export const listMcpEventWakes = async (cursor: string | null, limit: number) =>
  await db
    .selectDistinctOn([delivery.subscriptionId], {
      dueAt: delivery.dueAt,
      webhookId: delivery.subscriptionId,
    })
    .from(delivery)
    .where(cursor === null ? undefined : gt(delivery.subscriptionId, cursor))
    .orderBy(delivery.subscriptionId, ...retryFirstOrder)
    .limit(limit);

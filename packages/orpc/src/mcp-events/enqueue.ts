import { createHash } from "node:crypto";

import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mcpEventDelivery as delivery,
  mcpEventSubscription as subscription,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, count, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { discardExpiredDeliveries } from "./retention";

const pendingLimit = 100;

export const enqueueMcpNewMail = async (
  tx: DatabaseTransaction,
  input: {
    mailboxId: string;
    messageId: string;
    threadId: string;
    receivedAt: Date;
  }
) => {
  const local = serverEnv.QUIETER_DEPLOYMENT_ENV === "local";
  if (local) {
    if (serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture") {
      return;
    }
    assertLocalMailApiFixtureDatabase();
  }
  const now = new Date();
  const targets = await tx
    .select({ id: subscription.id })
    .from(subscription)
    .where(
      and(
        eq(subscription.mailboxId, input.mailboxId),
        lte(subscription.createdAt, input.receivedAt),
        or(isNull(subscription.expiresAt), gt(subscription.expiresAt, now))
      )
    )
    .orderBy(subscription.id)
    .for("update");
  if (targets.length === 0) {
    return;
  }
  // Count after acquiring subscription locks so concurrent receipts share the same limit.
  const ids = targets.map(({ id }) => id);
  await discardExpiredDeliveries(tx, ids);
  const counts = await tx
    .select({ id: delivery.subscriptionId, pending: count() })
    .from(delivery)
    .where(inArray(delivery.subscriptionId, ids))
    .groupBy(delivery.subscriptionId);
  const backlog = new Map(counts.map(({ id, pending }) => [id, pending]));
  const available = targets.filter(
    ({ id }) => (backlog.get(id) ?? 0) < pendingLimit
  );
  const rows = available.map(({ id }) => ({
    dueAt: now,
    id: `evt_${createHash("sha256")
      .update(JSON.stringify([id, input.messageId]))
      .digest("base64url")}`,
    messageId: input.messageId,
    queuedAt: now,
    receivedAt: input.receivedAt,
    subscriptionId: id,
    threadId: input.threadId,
  }));
  if (rows.length === 0) {
    return;
  }
  const queued = await tx
    .insert(delivery)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: delivery.subscriptionId });
  if (queued.some(({ id }) => backlog.get(id) === pendingLimit - 1)) {
    reportError(new Error("New mail event backlog reached capacity."), {
      operation: "mcp-event-enqueue",
    });
  }
  if (!local) {
    await Promise.all(
      queued
        .filter(({ id }) => !backlog.has(id))
        .map(async ({ id: scopeKey }) => {
          await enqueueMailDispatch(tx, {
            kind: "maintenance",
            scopeKey,
            task: "mcp-events",
          });
        })
    );
  }
};

import { createHash } from "node:crypto";

import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mcpEventDelivery as delivery,
  mcpEventSubscription as subscription,
  oauthConsent,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, count, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import { consumeRateLimit } from "../abuse-protection";
import { enqueueMailDispatch } from "../mail-dispatch";
import { discardExpiredDeliveries } from "./retention";

const pendingLimit = 100;
// Every subscription gets its own delivery, so a busy mailbox multiplies them.
const dailyLimitPerUser = 5000;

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
    .select({ id: subscription.id, userId: oauthConsent.userId })
    .from(subscription)
    .innerJoin(oauthConsent, eq(oauthConsent.id, subscription.consentId))
    .where(
      and(
        eq(subscription.mailboxId, input.mailboxId),
        lte(subscription.createdAt, input.receivedAt),
        or(isNull(subscription.expiresAt), gt(subscription.expiresAt, now))
      )
    )
    .orderBy(subscription.id)
    .for("update", { of: subscription });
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
  const overLimit = new Set<string | null>();
  // In a fixed order, so two mailboxes with the same people never deadlock.
  for (const userId of [
    ...new Set(available.map((target) => target.userId)),
  ].toSorted((a, b) => (a ?? "").localeCompare(b ?? ""))) {
    // oxlint-disable-next-line no-await-in-loop -- Few people share a mailbox.
    const { allowed } = await consumeRateLimit(
      {
        cost: available.filter((target) => target.userId === userId).length,
        key: `mcp-events:${userId}`,
        limit: dailyLimitPerUser,
        windowMs: 24 * 60 * 60_000,
      },
      tx
    );
    if (!allowed) {
      overLimit.add(userId);
    }
  }
  const rows = available
    .filter(({ userId }) => !overLimit.has(userId))
    .map(({ id }) => ({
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

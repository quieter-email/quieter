import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mcpEventDelivery as delivery,
  mcpEventSubscription as subscription,
} from "@quieter/database/schema";
import { and, inArray, sql } from "drizzle-orm";

export const retentionMs = 24 * 60 * 60_000;

export const discardExpiredDeliveries = async (
  tx: DatabaseTransaction,
  subscriptionIds: string[]
) => {
  const cutoff = new Date(Date.now() - retentionMs);
  const expired = await tx
    .delete(delivery)
    .where(
      and(
        inArray(delivery.subscriptionId, subscriptionIds),
        sql`coalesce(${delivery.queuedAt}, ${delivery.receivedAt}) <= ${cutoff.toISOString()}::timestamp`
      )
    )
    .returning({ id: delivery.subscriptionId });
  if (expired.length) {
    await tx
      .update(subscription)
      .set({ lastFailureAt: new Date() })
      .where(
        inArray(subscription.id, [...new Set(expired.map(({ id }) => id))])
      );
  }
};

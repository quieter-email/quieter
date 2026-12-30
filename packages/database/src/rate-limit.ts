import { and, eq, gt, lte, sql } from "drizzle-orm";

import { db } from "./client.ts";
import { rateLimitBucket } from "./schema.ts";

export const consumeRateLimit = async (
  input: {
    cost?: number;
    key: string;
    limit: number;
    windowMs: number;
  },
  /** Inside a transaction, a rollback also takes the count back. */
  database: Pick<typeof db, "insert"> = db
) => {
  const cost = input.cost ?? 1;
  if (!Number.isSafeInteger(cost) || cost < 1) {
    throw new RangeError("Rate limit cost must be a positive integer.");
  }
  const chargedCost = Math.min(cost, input.limit + 1);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.windowMs);
  const nowValue = now.toISOString();
  const expiresAtValue = expiresAt.toISOString();
  const isExpired = lte(rateLimitBucket.expiresAt, now);
  const [bucket] = await database
    .insert(rateLimitBucket)
    .values({
      count: chargedCost,
      expiresAt,
      key: input.key,
      windowStart: now,
    })
    .onConflictDoUpdate({
      set: {
        count: sql`case when ${isExpired} then ${chargedCost} else least(${rateLimitBucket.count}::bigint + ${chargedCost}, ${input.limit + 1}) end`,
        expiresAt: sql`case when ${isExpired} then ${expiresAtValue} else ${rateLimitBucket.expiresAt} end`,
        windowStart: sql`case when ${isExpired} then ${nowValue} else ${rateLimitBucket.windowStart} end`,
      },
      target: rateLimitBucket.key,
    })
    .returning({
      count: rateLimitBucket.count,
      expiresAt: rateLimitBucket.expiresAt,
    });

  return {
    allowed: bucket !== undefined && bucket.count <= input.limit,
    remaining: Math.max(0, input.limit - (bucket?.count ?? input.limit)),
    resetAt: bucket?.expiresAt ?? expiresAt,
  };
};

/** Takes back one count for work that never happened. */
export const refundRateLimit = async (key: string) => {
  await db
    .update(rateLimitBucket)
    .set({ count: sql`greatest(${rateLimitBucket.count} - 1, 0)` })
    .where(
      and(
        eq(rateLimitBucket.key, key),
        gt(rateLimitBucket.expiresAt, new Date())
      )
    );
};

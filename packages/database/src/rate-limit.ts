import { and, eq, gt, lte, sql } from "drizzle-orm";

import { db } from "./client.ts";
import { rateLimitBucket } from "./schema.ts";

/**
 * One IPv6 customer usually controls a whole /64 network, so limits that count
 * single addresses would never apply to them.
 */
export const getClientNetwork = (address: string) => {
  if (!address.includes(":")) {
    return address;
  }
  if (address.includes(".")) {
    return address.slice(address.lastIndexOf(":") + 1);
  }
  const [start, end] = address
    .split("::")
    .map((part) => (part === "" ? [] : part.split(":")));
  const groups =
    end === undefined
      ? start
      : [
          ...start,
          ...Array.from<string>({
            length: Math.max(0, 8 - start.length - end.length),
          }).fill("0"),
          ...end,
        ];
  return `${groups
    .slice(0, 4)
    .map((group) => group.toLowerCase().replace(/^0+(?=.)/u, ""))
    .join(":")}::/64`;
};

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

/** Whether an earlier count already used up the limit. Counts nothing itself. */
export const isRateLimitUsedUp = async (key: string, limit: number) => {
  const [bucket] = await db
    .select({ count: rateLimitBucket.count })
    .from(rateLimitBucket)
    .where(
      and(
        eq(rateLimitBucket.key, key),
        gt(rateLimitBucket.expiresAt, new Date())
      )
    )
    .limit(1);
  return bucket !== undefined && bucket.count >= limit;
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

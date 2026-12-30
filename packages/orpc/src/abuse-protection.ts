import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import { rateLimitBucket } from "@quieter/database/schema";
import { inArray, lt } from "drizzle-orm";

export { consumeRateLimit } from "@quieter/database/rate-limit";

export const assertRateLimit = async ({
  message = "Too many requests. Try again shortly.",
  ...limit
}: Parameters<typeof consumeRateLimit>[0] & { message?: string }) => {
  const { allowed } = await consumeRateLimit(limit);
  if (!allowed) {
    throw new ORPCError("TOO_MANY_REQUESTS", { message });
  }
};

export const cleanupRateLimitBuckets = async () => {
  const removed = await db
    .delete(rateLimitBucket)
    .where(
      inArray(
        rateLimitBucket.key,
        db
          .select({ key: rateLimitBucket.key })
          .from(rateLimitBucket)
          .where(lt(rateLimitBucket.expiresAt, new Date()))
          .orderBy(rateLimitBucket.expiresAt)
          .limit(5000)
          .for("update", { skipLocked: true })
      )
    )
    .returning({ key: rateLimitBucket.key });
  return { deleted: removed.length };
};

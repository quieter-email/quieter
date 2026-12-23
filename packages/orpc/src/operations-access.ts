import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { platformAdmin } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

export const hasPlatformOperationsAccess = async (
  userId: string,
  executor: DatabaseExecutor = db,
  options?: { lock?: boolean }
) => {
  const query = executor
    .select({ userId: platformAdmin.userId })
    .from(platformAdmin)
    .where(eq(platformAdmin.userId, userId))
    .limit(1);
  const [membership] = await (options?.lock === true
    ? query.for("key share")
    : query);
  return membership !== undefined;
};

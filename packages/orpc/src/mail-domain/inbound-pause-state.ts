import { db } from "@quieter/database/client";
import { inboundMailPause } from "@quieter/database/schema";
import { and, eq, isNotNull } from "drizzle-orm";

export const isInboundMailPaused = async (
  organizationId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const [paused] = await database
    .select({ reason: inboundMailPause.reason })
    .from(inboundMailPause)
    .where(
      and(
        eq(inboundMailPause.organizationId, organizationId),
        isNotNull(inboundMailPause.pausedAt)
      )
    )
    .limit(1);
  return paused !== undefined;
};

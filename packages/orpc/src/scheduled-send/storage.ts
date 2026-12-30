import { ORPCError } from "@orpc/server";
import { assertHostedStorageRoom } from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type { scheduledMailSend } from "@quieter/database/schema";

import { consumeRateLimit } from "../abuse-protection";
import { FREE_DRAFT_BYTES } from "../managed-mail/messages/drafts";

/** What someone without storage room can still hold in a day, in kilobytes. */
const DAILY_HELD_KILOBYTES = 100_000;

/**
 * Canceling puts a message back as a draft, which must always work. So the room
 * is checked before it is held. Sending now keeps working on a full plan, but
 * only up to a daily amount, because each of those can come back as a draft.
 */
export const assertRoomForHeldSend = async (input: {
  bytes: number;
  deliveryKind: typeof scheduledMailSend.$inferSelect.deliveryKind;
  organizationId: string;
  userId: string;
}) => {
  try {
    await assertHostedStorageRoom(input.organizationId);
  } catch (error) {
    if (
      !(error instanceof ORPCError) ||
      (input.deliveryKind === "scheduled" && input.bytes > FREE_DRAFT_BYTES)
    ) {
      throw error;
    }
    // A refused message rolls back, so a smaller one still fits today.
    await db.transaction(async (transaction) => {
      const { allowed } = await consumeRateLimit(
        {
          cost: Math.ceil(input.bytes / 1000),
          key: `scheduled-send-without-room:${input.userId}`,
          limit: DAILY_HELD_KILOBYTES,
          windowMs: 86_400_000,
        },
        transaction
      );
      if (!allowed) {
        throw error;
      }
    });
  }
};

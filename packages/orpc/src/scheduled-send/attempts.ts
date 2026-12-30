import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import {
  scheduledMailSend,
  scheduledMailSendAbandonment,
} from "@quieter/database/schema";
import { and, eq, inArray, sql } from "drizzle-orm";

const MAX_HELD_SENDS = 200;

type ScheduledSendAttempt = {
  mailboxId: string;
  userId: string;
  sendOperationId: string;
};

export const withScheduledSendAttemptLock = async <Result>(
  scope: ScheduledSendAttempt,
  run: (database: DatabaseTransaction) => Promise<Result>
) =>
  await db.transaction(async (database) => {
    await database.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["scheduled-send", scope.mailboxId, scope.userId, scope.sendOperationId])}, 0))`
    );
    return await run(database);
  });

/**
 * Each waiting message keeps its attachments stored. The two kinds count apart,
 * so scheduled messages never stop someone from sending now.
 */
export const assertCanHoldAnotherSend = async (
  input: { deliveryKind: "scheduled" | "undo"; userId: string },
  database: DatabaseExecutor
) => {
  const held = await database.$count(
    scheduledMailSend,
    and(
      eq(scheduledMailSend.userId, input.userId),
      eq(scheduledMailSend.deliveryKind, input.deliveryKind),
      inArray(scheduledMailSend.status, [
        "preparing",
        "scheduled",
        "sending",
        "failed",
        "uncertain",
      ])
    )
  );
  if (held >= MAX_HELD_SENDS) {
    throw new ORPCError("FORBIDDEN", {
      message:
        input.deliveryKind === "undo"
          ? "Too many messages are waiting or failed. Open Sent to clear some."
          : `You can schedule ${MAX_HELD_SENDS} messages at a time. Cancel one to add another.`,
    });
  }
};

export const assertScheduledSendAttemptActive = async (
  scope: ScheduledSendAttempt,
  database: DatabaseExecutor = db,
  deliveryKind: "scheduled" | "undo" = "scheduled"
) => {
  const [abandoned] = await database
    .select({ sendOperationId: scheduledMailSendAbandonment.sendOperationId })
    .from(scheduledMailSendAbandonment)
    .where(
      and(
        eq(scheduledMailSendAbandonment.mailboxId, scope.mailboxId),
        eq(scheduledMailSendAbandonment.userId, scope.userId),
        eq(scheduledMailSendAbandonment.sendOperationId, scope.sendOperationId)
      )
    )
    .limit(1);
  if (abandoned !== undefined) {
    throw new ORPCError("CONFLICT", {
      data: { scheduleAttemptAbandoned: true },
      message:
        deliveryKind === "undo"
          ? "This send attempt was canceled. Return to your draft before sending again."
          : "This scheduling attempt was canceled. Choose a new send time.",
    });
  }
};

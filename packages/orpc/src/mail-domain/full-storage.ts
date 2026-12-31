import {
  getAccountBillingEntitlement,
  getStoredAccountPlan,
} from "@quieter/billing/entitlements";
import { getStoredMailBytes } from "@quieter/billing/plan-capacity";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import { inboundMailPause } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";

import {
  getUnfundedTeamId,
  listReceivingTeams,
  lockBill,
  notifyBill,
} from "./bill-teams";
import { clearStops, runStopSteps } from "./stop-steps";

const DAY_MS = 86_400_000;
/** Others decide how much mail arrives, so it only stops far over the limit. */
const STOP_AT_LIMITS = 3;

type Level = "full" | "ok" | "over" | "unpaid";

const readLevel = async (
  payerUserId: string,
  client: Parameters<typeof getStoredMailBytes>[1]
): Promise<Level> => {
  const plan = await getStoredAccountPlan(payerUserId, client);
  if (plan === "free") {
    return "unpaid";
  }
  const limit = PLAN_LIMITS[plan].hostedStorageBytes;
  const stored = await getStoredMailBytes(payerUserId, client);
  if (stored > limit * STOP_AT_LIMITS) {
    return "over";
  }
  return stored > limit ? "full" : "ok";
};

/** Says once that nothing large can be added while mail keeps arriving. */
const noteFullStorage = async (payerUserId: string, now: Date) => {
  const before = await listReceivingTeams(payerUserId, "storage", db);
  if (
    before.length > 0 &&
    before.every(
      (team) => team.noticeSentAt === null || team.isForPreviousPayer
    )
  ) {
    await notifyBill(payerUserId, {
      reason: "storage",
      stopsAt: "never",
      teamNames: before.map(({ name }) => name),
    });
  }
  await db.transaction(async (transaction) => {
    await lockBill(transaction, payerUserId);
    if ((await readLevel(payerUserId, transaction)) !== "full") {
      return;
    }
    // Also ends a stop from when the bill was further over the limit.
    await clearStops(transaction, {
      reason: "storage",
      subjectId: payerUserId,
    });
    const teams = await listReceivingTeams(payerUserId, "storage", transaction);
    if (teams.length > 0) {
      await transaction.insert(inboundMailPause).values(
        teams.map(({ id }) => ({
          noticeOnly: true,
          noticeSentAt: now,
          organizationId: id,
          reason: "storage" as const,
        }))
      );
    }
  });
};

/**
 * Follows how much mail a bill stores. Uploads are refused as soon as it is
 * full. Mail that arrives stops only at three times the limit, after the same
 * warnings as an ended plan. Returns when to look again.
 */
export const updateStorageState = async (payerUserId: string, now: Date) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" ||
    getUnfundedTeamId(payerUserId) !== null
  ) {
    return null;
  }
  // Throws while the plan cannot be confirmed, so an outage changes nothing.
  await getAccountBillingEntitlement(payerUserId);
  const level = await readLevel(payerUserId, db);
  if (level === "unpaid") {
    // The ended plan decides, and the next one asks for this check again.
    return null;
  }
  if (level === "full") {
    await noteFullStorage(payerUserId, now);
    return null;
  }
  if (level === "ok") {
    await db.transaction(async (transaction) => {
      await lockBill(transaction, payerUserId);
      if ((await readLevel(payerUserId, transaction)) === "ok") {
        await clearStops(transaction, {
          reason: "storage",
          subjectId: payerUserId,
        });
      }
    });
    return null;
  }
  const next = await runStopSteps(
    {
      isStillTrue: async (transaction) =>
        (await readLevel(payerUserId, transaction)) === "over",
      reason: "storage",
      subjectId: payerUserId,
    },
    now
  );
  // Little deletions can add up without passing a step of any counter.
  return new Date(
    Math.min(next?.getTime() ?? Infinity, now.getTime() + DAY_MS)
  );
};

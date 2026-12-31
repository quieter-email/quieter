import {
  getAccountBillingEntitlement,
  getAccountSubscriptionRecord,
  getActiveOverride,
  getStoredAccountPlan,
} from "@quieter/billing/entitlements";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { billingAccountSettings } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { eq } from "drizzle-orm";

import { getUnfundedTeamId, lockBill } from "./bill-teams";
import { clearStops, runStopSteps } from "./stop-steps";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The provider confirms a renewal some time after the period ends. */
const RENEWAL_CHECK_MS = HOUR_MS / 6;

type PlanState = { nextAt: Date | null; status: "ended" | "paid" | "unknown" };

const readStoredStatus = async (
  payerUserId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const subscription = await getAccountSubscriptionRecord(payerUserId, {
    database,
    storedOnly: true,
  });
  return subscription?.status;
};

const readPlanState = async (
  subjectId: string,
  now: Date
): Promise<PlanState> => {
  if (getUnfundedTeamId(subjectId) !== null) {
    return { nextAt: null, status: "ended" };
  }
  const [closing] = await db
    .select({ deletionRequestedAt: billingAccountSettings.deletionRequestedAt })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, subjectId));
  if (closing !== undefined && closing.deletionRequestedAt !== null) {
    // Deleting the account removes its teams, unless the deletion fails.
    return { nextAt: new Date(now.getTime() + DAY_MS), status: "unknown" };
  }
  // Throws while the provider cannot confirm the plan, so an outage there never
  // counts as an ended plan.
  const { account, hasUnlimitedAccess } =
    await getAccountBillingEntitlement(subjectId);
  if (hasUnlimitedAccess) {
    const override = await getActiveOverride(subjectId);
    return { nextAt: override?.expiresAt ?? null, status: "paid" };
  }
  const nextCheck = now.getTime() + RENEWAL_CHECK_MS;
  if (account !== null) {
    return {
      nextAt: new Date(
        Math.max(
          account.currentPeriodEnd.getTime() + RENEWAL_CHECK_MS,
          nextCheck
        )
      ),
      status: "paid",
    };
  }
  const storedStatus = await readStoredStatus(subjectId);
  if (storedStatus === "active" || storedStatus === "trialing") {
    // The period ended and the renewal is not confirmed yet.
    return { nextAt: new Date(now.getTime() + HOUR_MS), status: "unknown" };
  }
  if (storedStatus === "past_due") {
    // The payment is still being retried. Its outcome sets an earlier date.
    return { nextAt: new Date(now.getTime() + DAY_MS), status: "unknown" };
  }
  return { nextAt: null, status: "ended" };
};

/** A plan can start or a payer can change while an email goes out. */
const isStillEnded = async (
  subjectId: string,
  transaction: DatabaseTransaction
) =>
  getUnfundedTeamId(subjectId) !== null ||
  ((await getStoredAccountPlan(subjectId, transaction)) === "free" &&
    !["active", "past_due", "trialing"].includes(
      (await readStoredStatus(subjectId, transaction)) ?? ""
    ));

const resumeTeams = async (subjectId: string) =>
  await db.transaction(async (transaction) => {
    await lockBill(transaction, subjectId);
    if ((await getStoredAccountPlan(subjectId, transaction)) === "free") {
      return false;
    }
    await clearStops(transaction, { reason: "plan", subjectId });
    return true;
  });

/**
 * Warns twice and then stops incoming mail for the teams of a bill whose plan
 * ended, and starts it again with the next plan. Mail that already arrived stays
 * readable. Returns when to look again.
 */
export const updatePlanState = async (subjectId: string, now: Date) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return null;
  }
  const { nextAt, status } = await readPlanState(subjectId, now);
  if (status === "unknown") {
    return nextAt;
  }
  if (status === "paid") {
    // A plan that ended a moment ago is looked at again right away.
    return (await resumeTeams(subjectId)) ? nextAt : now;
  }
  return await runStopSteps(
    {
      isStillTrue: async (transaction) =>
        await isStillEnded(subjectId, transaction),
      reason: "plan",
      subjectId,
    },
    now
  );
};

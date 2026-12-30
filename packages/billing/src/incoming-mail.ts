import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  billingAccountSettings,
  billingPeriodUsage,
} from "@quieter/database/schema";
import { and, eq, sql } from "drizzle-orm";

import { getBillingPeriodFilter } from "./budget.ts";
import type { BillingAccount } from "./entitlements.ts";
import { PLAN_LIMITS } from "./plans.ts";
import { applyManagedUsageMarkup } from "./ses-pricing.ts";

const MICRO_CENTS_PER_CENT = 1_000_000;

/**
 * Other people decide how much mail arrives. Each plan therefore includes an
 * allowance of its own, and mail beyond it uses the balance only as far as the
 * payer chose. Amounts are customer prices, like the ledger.
 */
export const getIncomingMailBudget = async (
  account: BillingAccount,
  client: Pick<typeof db, "select">
) => {
  const [[used], [settings]] = await Promise.all([
    client
      .select({
        charged:
          sql`coalesce(sum(${billingPeriodUsage.chargeableCostMicroCents}), 0)`.mapWith(
            Number
          ),
        total:
          sql`coalesce(sum(${billingPeriodUsage.costMicroCents}), 0)`.mapWith(
            Number
          ),
      })
      .from(billingPeriodUsage)
      .where(
        and(
          getBillingPeriodFilter(account),
          eq(billingPeriodUsage.category, "mail"),
          eq(billingPeriodUsage.kind, "inbound")
        )
      ),
    client
      .select({ limitCents: billingAccountSettings.incomingMailLimitCents })
      .from(billingAccountSettings)
      .where(
        eq(billingAccountSettings.userId, account.billingOwnerUserId ?? "")
      )
      .limit(1),
  ]);
  const allowanceMicroCents = applyManagedUsageMarkup({
    sesCostUsdMicroCents:
      PLAN_LIMITS[account.product].incomingMailCostCents * MICRO_CENTS_PER_CENT,
  });
  const chargedMicroCents = used?.charged ?? 0;
  const limitMicroCents = (settings?.limitCents ?? 0) * MICRO_CENTS_PER_CENT;
  return {
    allowanceMicroCents,
    allowanceRemainingMicroCents: Math.max(
      0,
      allowanceMicroCents - ((used?.total ?? 0) - chargedMicroCents)
    ),
    chargedMicroCents,
    limitMicroCents,
    limitRemainingMicroCents: Math.max(0, limitMicroCents - chargedMicroCents),
  };
};

export const updateIncomingMailLimit = async (input: {
  limitCents: number;
  userId: string;
}) => {
  const values = {
    incomingMailLimitCents: input.limitCents,
    updatedAt: new Date(),
  };
  const [saved] = await db
    .insert(billingAccountSettings)
    .values({ ...values, userId: input.userId })
    .onConflictDoUpdate({
      set: values,
      target: billingAccountSettings.userId,
    })
    .returning({ userId: billingAccountSettings.userId });
  if (saved === undefined) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "The limit for incoming mail could not be saved.",
    });
  }
};

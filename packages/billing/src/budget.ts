import type { db } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingCreditBalance,
  billingCreditUsageEvent,
  billingPeriodUsage,
  billingSubscription,
  organizationMailUsageSettings,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { BillingAccount } from "./entitlements.ts";

const OPEN_SEND_STATUSES = [
  "prepared",
  "submitting",
  "accepted",
  "unknown",
] as const;

export const assertBillingMoney = (...amounts: number[]) => {
  if (amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 0)) {
    throw new RangeError("Billing amounts must be safe nonnegative integers.");
  }
};

/** The plan balance pays first, then top-up credits. We bear anything beyond. */
export const calculateBillingLiability = (input: {
  authorizedCostMicroCents: number | null;
  costMicroCents: number;
  includedRemainingMicroCents: number;
  topUpRemainingMicroCents: number;
}) => {
  assertBillingMoney(
    input.costMicroCents,
    input.includedRemainingMicroCents,
    input.topUpRemainingMicroCents
  );
  if (input.authorizedCostMicroCents !== null) {
    assertBillingMoney(input.authorizedCostMicroCents);
  }
  const chargeableCostMicroCents = Math.min(
    input.costMicroCents,
    input.authorizedCostMicroCents ?? Number.MAX_SAFE_INTEGER,
    input.includedRemainingMicroCents + input.topUpRemainingMicroCents
  );
  return {
    chargeableCostMicroCents,
    topUpCostMicroCents: Math.max(
      0,
      chargeableCostMicroCents - input.includedRemainingMicroCents
    ),
  };
};

/** Rows of the payer's usage in this period, one per team and kind. */
export const getBillingPeriodFilter = (account: BillingAccount) =>
  account.scope === "account" &&
  account.billingOwnerUserId !== undefined &&
  account.providerSubscriptionId !== undefined
    ? and(
        eq(billingPeriodUsage.userId, account.billingOwnerUserId),
        eq(
          billingPeriodUsage.providerSubscriptionId,
          account.providerSubscriptionId
        ),
        eq(billingPeriodUsage.billingPeriodStart, account.currentPeriodStart)
      )
    : sql`false`;

/**
 * Top-up credits that are paid, not taken back and not used yet. Below zero
 * when credits were refunded after they were spent.
 */
export const getTopUpLedgerMicroCents = async (
  userId: string,
  client: Pick<typeof db, "select">
) => {
  const [balance] = await client
    .select({ microCents: billingCreditBalance.microCents })
    .from(billingCreditBalance)
    .where(eq(billingCreditBalance.userId, userId));
  return balance?.microCents ?? 0;
};

export const getTopUpBalanceMicroCents = async (
  userId: string,
  client: Pick<typeof db, "select">
) => Math.max(0, await getTopUpLedgerMicroCents(userId, client));

/** No AI request runs this long. Its answer was lost, so it holds nothing. */
const MAX_AI_HOLD_MS = 2 * 3_600_000;
/** A send without an answer must not lock paid credits forever. */
const MAX_MAIL_HOLD_MS = 30 * 86_400_000;

/**
 * What requests that still run may cost at most. Admission splits each hold
 * into a plan part, which ends with its period, and a top-up part, which does
 * not. Only open requests are read, never the payer's history.
 */
const getOpenHolds = async (
  account: BillingAccount & { billingOwnerUserId: string },
  client: Pick<typeof db, "select">,
  exclude: { mailSendId?: string; usageDedupeKey?: string }
) => {
  const now = Date.now();
  const select = (hold: {
    cost: PgColumn;
    createdAt: PgColumn;
    organizationId: PgColumn;
    topUp: SQL;
  }) => {
    const isThisPeriod = and(
      gte(hold.createdAt, account.currentPeriodStart),
      lt(hold.createdAt, account.currentPeriodEnd)
    );
    return {
      plan: sql`coalesce(sum(${hold.cost} - ${hold.topUp}) filter (where ${isThisPeriod}), 0)`.mapWith(
        Number
      ),
      teamTopUp:
        sql`coalesce(sum(${hold.topUp}) filter (where ${and(isThisPeriod, eq(hold.organizationId, account.organizationId))}), 0)`.mapWith(
          Number
        ),
      topUp: sql`coalesce(sum(${hold.topUp}), 0)`.mapWith(Number),
    };
  };
  const mailDedupeKey = sql`'mail:outbound:' || ${organizationMailSendIdempotency.organizationId} || ':' || (${organizationMailSendIdempotency.response}->>'messageId')`;
  const [[ai], [mail]] = await Promise.all([
    client
      .select(
        select({
          cost: aiCreditReservation.reservedCostMicroCents,
          createdAt: aiCreditReservation.createdAt,
          organizationId: aiCreditReservation.organizationId,
          topUp: sql`coalesce((${aiCreditReservation.account}->>'topUpReservedMicroCents')::bigint, 0)`,
        })
      )
      .from(aiCreditReservation)
      .where(
        and(
          eq(aiCreditReservation.billingUserId, account.billingOwnerUserId),
          eq(aiCreditReservation.status, "reserved"),
          gte(aiCreditReservation.createdAt, new Date(now - MAX_AI_HOLD_MS))
        )
      ),
    client
      .select(
        select({
          cost: organizationMailSendIdempotency.estimatedCostMicroCents,
          createdAt: organizationMailSendIdempotency.createdAt,
          organizationId: organizationMailSendIdempotency.organizationId,
          topUp: sql`coalesce((${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'topUpReservedMicroCents')::bigint, 0)`,
        })
      )
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(
            organizationMailSendIdempotency.billingUserId,
            account.billingOwnerUserId
          ),
          inArray(organizationMailSendIdempotency.status, OPEN_SEND_STATUSES),
          gte(
            organizationMailSendIdempotency.createdAt,
            new Date(now - MAX_MAIL_HOLD_MS)
          ),
          exclude.mailSendId === undefined
            ? undefined
            : ne(organizationMailSendIdempotency.id, exclude.mailSendId),
          exclude.usageDedupeKey === undefined
            ? undefined
            : sql`${mailDedupeKey} is distinct from ${exclude.usageDedupeKey}`,
          // Already charged, but not marked as complete yet.
          sql`not exists (select 1 from ${billingCreditUsageEvent}
            where ${billingCreditUsageEvent.dedupeKey} = ${mailDedupeKey})`
        )
      ),
  ]);
  return {
    plan: (ai?.plan ?? 0) + (mail?.plan ?? 0),
    teamTopUp: (ai?.teamTopUp ?? 0) + (mail?.teamTopUp ?? 0),
    topUp: (ai?.topUp ?? 0) + (mail?.topUp ?? 0),
  };
};

// Admission reserves capacity; settlement consumes only actual usage. Call under
// the payer's lock to apply account and team limits together.
export const getBillingBudget = async (
  account: BillingAccount,
  client: Pick<typeof db, "select">,
  exclude: { mailSendId?: string; usageDedupeKey?: string } = {}
) => {
  const { billingOwnerUserId } = account;
  const [[used], [period], [teamSettings], topUpLedgerMicroCents, holds] =
    await Promise.all([
      client
        .select({
          beyondPlan:
            sql`coalesce(sum(${billingPeriodUsage.beyondPlanMicroCents}), 0)`.mapWith(
              Number
            ),
          chargeable:
            sql`coalesce(sum(${billingPeriodUsage.chargeableCostMicroCents}), 0)`.mapWith(
              Number
            ),
          teamBeyondPlan:
            sql`coalesce(sum(${billingPeriodUsage.beyondPlanMicroCents}) filter (where ${eq(billingPeriodUsage.organizationId, account.organizationId)}), 0)`.mapWith(
              Number
            ),
        })
        .from(billingPeriodUsage)
        .where(getBillingPeriodFilter(account)),
      client
        .select({
          creditAmountCents: billingSubscription.periodCreditAmountCents,
        })
        .from(billingSubscription)
        .where(
          and(
            eq(
              billingSubscription.providerSubscriptionId,
              account.providerSubscriptionId ?? ""
            ),
            eq(billingSubscription.userId, billingOwnerUserId ?? ""),
            eq(billingSubscription.scope, "account"),
            eq(
              billingSubscription.currentPeriodStart,
              account.currentPeriodStart
            )
          )
        )
        .limit(1),
      client
        .select()
        .from(organizationMailUsageSettings)
        .where(
          eq(
            organizationMailUsageSettings.organizationId,
            account.organizationId
          )
        )
        .limit(1),
      billingOwnerUserId === undefined
        ? 0
        : getTopUpLedgerMicroCents(billingOwnerUserId, client),
      billingOwnerUserId === undefined
        ? { plan: 0, teamTopUp: 0, topUp: 0 }
        : getOpenHolds({ ...account, billingOwnerUserId }, client, exclude),
    ]);
  const usage = {
    beyondPlan: used?.beyondPlan ?? 0,
    chargeable: used?.chargeable ?? 0,
    credit:
      (period?.creditAmountCents ?? account.creditAmountCents) * 1_000_000,
    teamBeyondPlan: used?.teamBeyondPlan ?? 0,
  };
  const topUpBalanceMicroCents = Math.max(0, topUpLedgerMicroCents);
  assertBillingMoney(
    ...Object.values(usage),
    ...Object.values(holds),
    topUpBalanceMicroCents
  );
  const settledIncludedRemainingMicroCents = Math.max(
    0,
    usage.credit - Math.max(0, usage.chargeable - usage.beyondPlan)
  );
  const includedRemainingMicroCents = Math.max(
    0,
    settledIncludedRemainingMicroCents - holds.plan
  );
  // A team can be kept from using top-up credits, or limited per month.
  const { monthlyOverageLimitMicroCents, overageEnabled } = teamSettings ?? {
    monthlyOverageLimitMicroCents: null,
    overageEnabled: true,
  };
  const teamCap = overageEnabled
    ? (monthlyOverageLimitMicroCents ?? Number.MAX_SAFE_INTEGER)
    : 0;
  const teamRemaining = Math.max(0, teamCap - usage.teamBeyondPlan);
  const unheldTopUpMicroCents = Math.max(
    0,
    topUpBalanceMicroCents - holds.topUp
  );
  const topUpRemainingMicroCents = Math.min(
    unheldTopUpMicroCents,
    Math.max(0, teamRemaining - holds.teamTopUp)
  );
  return {
    authorizedCostMicroCents: Math.min(
      Number.MAX_SAFE_INTEGER,
      includedRemainingMicroCents + topUpRemainingMicroCents
    ),
    includedRemainingMicroCents,
    /** The team may not use added credits, or used all it is allowed to. */
    isPlanOnly: teamRemaining === 0,
    pendingMicroCents: holds.plan + holds.topUp,
    settledIncludedRemainingMicroCents,
    settledTopUpBalanceMicroCents: topUpBalanceMicroCents,
    settledTopUpRemainingMicroCents: Math.min(
      topUpBalanceMicroCents,
      teamRemaining
    ),
    topUpRemainingMicroCents,
    /** Without the team limit, for usage that was already admitted. */
    unheldTopUpMicroCents,
  };
};

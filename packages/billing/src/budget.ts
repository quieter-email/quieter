import type { db } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  organizationMailUsageSettings,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  sql,
  sum,
} from "drizzle-orm";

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

export const getBillingLedgerPeriodFilter = (account: BillingAccount) =>
  account.scope === "account" && account.billingOwnerUserId !== undefined
    ? and(
        eq(billingCreditUsageEvent.userId, account.billingOwnerUserId),
        eq(billingCreditUsageEvent.scope, "account"),
        eq(
          billingCreditUsageEvent.billingPeriodStart,
          account.currentPeriodStart
        ),
        account.providerSubscriptionId === undefined
          ? sql`false`
          : eq(
              billingCreditUsageEvent.providerSubscriptionId,
              account.providerSubscriptionId
            )
      )
    : and(
        eq(billingCreditUsageEvent.organizationId, account.organizationId),
        eq(billingCreditUsageEvent.scope, "team"),
        gte(billingCreditUsageEvent.createdAt, account.currentPeriodStart),
        lt(billingCreditUsageEvent.createdAt, account.currentPeriodEnd)
      );

/**
 * Top-up credits that are paid, not taken back and not used yet. Below zero
 * when credits were refunded after they were spent.
 */
export const getTopUpLedgerMicroCents = async (
  userId: string,
  client: Pick<typeof db, "select">
) => {
  const [[bought], [used]] = await Promise.all([
    client
      .select({
        cents:
          sql`coalesce(sum(${billingTopUp.amountCents} - ${billingTopUp.reversedCents}), 0)`.mapWith(
            Number
          ),
      })
      .from(billingTopUp)
      .where(
        and(
          eq(billingTopUp.userId, userId),
          eq(billingTopUp.status, "paid"),
          isNull(billingTopUp.disputedAt)
        )
      ),
    client
      .select({
        microCents:
          sql`coalesce(${sum(billingCreditUsageEvent.topUpCostMicroCents)}, 0)`.mapWith(
            Number
          ),
      })
      .from(billingCreditUsageEvent)
      .where(
        and(
          eq(billingCreditUsageEvent.userId, userId),
          gt(billingCreditUsageEvent.topUpCostMicroCents, 0)
        )
      ),
  ]);
  return (bought?.cents ?? 0) * 1_000_000 - (used?.microCents ?? 0);
};

export const getTopUpBalanceMicroCents = async (
  userId: string,
  client: Pick<typeof db, "select">
) => Math.max(0, await getTopUpLedgerMicroCents(userId, client));

const MAX_CARRIED_HOLD_MS = 30 * 86_400_000;

/** What requests admitted before this period still hold of the top-up credits. */
const getCarriedTopUpHolds = async (
  userId: string,
  periodStart: Date,
  client: Pick<typeof db, "select">,
  excludedMailSendId?: string
) => {
  // A request without an answer must not lock paid credits forever.
  const oldest = new Date(periodStart.getTime() - MAX_CARRIED_HOLD_MS);
  const [[ai], [mail]] = await Promise.all([
    client
      .select({
        held: sql`coalesce(sum((${aiCreditReservation.account}->>'topUpReservedMicroCents')::bigint), 0)`.mapWith(
          Number
        ),
      })
      .from(aiCreditReservation)
      .where(
        and(
          eq(aiCreditReservation.billingUserId, userId),
          eq(aiCreditReservation.status, "reserved"),
          gte(aiCreditReservation.createdAt, oldest),
          lt(aiCreditReservation.createdAt, periodStart)
        )
      ),
    client
      .select({
        held: sql`coalesce(sum((${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'topUpReservedMicroCents')::bigint), 0)`.mapWith(
          Number
        ),
      })
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(organizationMailSendIdempotency.billingUserId, userId),
          inArray(organizationMailSendIdempotency.status, OPEN_SEND_STATUSES),
          gte(organizationMailSendIdempotency.createdAt, oldest),
          lt(organizationMailSendIdempotency.createdAt, periodStart),
          excludedMailSendId === undefined
            ? undefined
            : ne(organizationMailSendIdempotency.id, excludedMailSendId),
          sql`not exists (select 1 from ${billingCreditUsageEvent}
            where ${billingCreditUsageEvent.dedupeKey} = 'mail:outbound:' || ${organizationMailSendIdempotency.organizationId} || ':' || (${organizationMailSendIdempotency.response}->>'messageId'))`
        )
      ),
  ]);
  return (ai?.held ?? 0) + (mail?.held ?? 0);
};

// Admission reserves capacity; settlement consumes only actual usage. Call under
// payer and source team locks to apply account and team caps together.
export const getBillingBudget = async (
  account: BillingAccount,
  client: Pick<typeof db, "select">,
  exclude: { mailSendId?: string; usageDedupeKey?: string } = {}
) => {
  const [totals] = await client
    .select({
      beyondPlanMicroCents:
        sql`coalesce(sum(${billingCreditUsageEvent.billableCostMicroCents} + coalesce(${billingCreditUsageEvent.topUpCostMicroCents}, 0)), 0)`.mapWith(
          Number
        ),
      chargeableCostMicroCents:
        sql`coalesce(sum(coalesce(${billingCreditUsageEvent.chargeableCostMicroCents}, ${billingCreditUsageEvent.costMicroCents})), 0)`.mapWith(
          Number
        ),
    })
    .from(billingCreditUsageEvent)
    .where(getBillingLedgerPeriodFilter(account));
  const usage = {
    beyondPlanMicroCents: totals?.beyondPlanMicroCents ?? 0,
    chargeableCostMicroCents: totals?.chargeableCostMicroCents ?? 0,
    creditAmountMicroCents: account.creditAmountCents * 1_000_000,
  };
  if (
    account.scope === "account" &&
    account.providerSubscriptionId !== undefined
  ) {
    const [period] = await client
      .select({
        creditAmountCents: billingSubscription.periodCreditAmountCents,
      })
      .from(billingSubscription)
      .where(
        and(
          eq(
            billingSubscription.providerSubscriptionId,
            account.providerSubscriptionId
          ),
          eq(billingSubscription.userId, account.billingOwnerUserId ?? ""),
          eq(billingSubscription.scope, "account"),
          eq(billingSubscription.currentPeriodStart, account.currentPeriodStart)
        )
      )
      .limit(1);
    if (
      period?.creditAmountCents !== null &&
      period?.creditAmountCents !== undefined
    ) {
      usage.creditAmountMicroCents = period.creditAmountCents * 1_000_000;
    }
  }
  const [teamSettings] = await client
    .select()
    .from(organizationMailUsageSettings)
    .where(
      eq(organizationMailUsageSettings.organizationId, account.organizationId)
    )
    .limit(1);
  const settings = teamSettings ?? {
    monthlyOverageLimitMicroCents: null,
    overageEnabled: true,
  };
  const topUpBalanceMicroCents =
    account.scope === "account" && account.billingOwnerUserId !== undefined
      ? await getTopUpBalanceMicroCents(account.billingOwnerUserId, client)
      : 0;
  const carriedTopUpHolds =
    topUpBalanceMicroCents > 0 && account.billingOwnerUserId !== undefined
      ? await getCarriedTopUpHolds(
          account.billingOwnerUserId,
          account.currentPeriodStart,
          client,
          exclude.mailSendId
        )
      : 0;
  const [[ai], [mail], [teamUsage]] = await Promise.all([
    client
      .select({
        cost: sql`coalesce(${sum(aiCreditReservation.reservedCostMicroCents)}, 0)`.mapWith(
          Number
        ),
        planOnlyCost:
          sql`coalesce(sum(case when ${aiCreditReservation.account}->>'includedOnly' = 'true' then ${aiCreditReservation.reservedCostMicroCents} else 0 end), 0)`.mapWith(
            Number
          ),
        teamCost:
          sql`coalesce(sum(case when ${aiCreditReservation.organizationId} = ${account.organizationId} and ${aiCreditReservation.account}->>'includedOnly' is distinct from 'true' then ${aiCreditReservation.reservedCostMicroCents} else 0 end), 0)`.mapWith(
            Number
          ),
      })
      .from(aiCreditReservation)
      .where(
        and(
          account.scope === "account" &&
            account.billingOwnerUserId !== undefined
            ? and(
                eq(
                  aiCreditReservation.billingUserId,
                  account.billingOwnerUserId
                ),
                sql`${aiCreditReservation.account}->>'scope' = 'account'`
              )
            : and(
                eq(aiCreditReservation.organizationId, account.organizationId),
                sql`coalesce(${aiCreditReservation.account}->>'scope', 'team') = 'team'`
              ),
          eq(aiCreditReservation.status, "reserved"),
          gte(aiCreditReservation.createdAt, account.currentPeriodStart),
          lt(aiCreditReservation.createdAt, account.currentPeriodEnd)
        )
      ),
    client
      .select({
        cost: sql`coalesce(${sum(organizationMailSendIdempotency.estimatedCostMicroCents)}, 0)`.mapWith(
          Number
        ),
        planOnlyCost:
          sql`coalesce(sum(case when ${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'includedOnly' = 'true' then ${organizationMailSendIdempotency.estimatedCostMicroCents} else 0 end), 0)`.mapWith(
            Number
          ),
        teamCost:
          sql`coalesce(sum(case when ${organizationMailSendIdempotency.organizationId} = ${account.organizationId} and ${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'includedOnly' is distinct from 'true' then ${organizationMailSendIdempotency.estimatedCostMicroCents} else 0 end), 0)`.mapWith(
            Number
          ),
      })
      .from(organizationMailSendIdempotency)
      .leftJoin(
        billingCreditUsageEvent,
        eq(
          billingCreditUsageEvent.dedupeKey,
          sql`'mail:outbound:' || ${organizationMailSendIdempotency.organizationId} || ':' || (${organizationMailSendIdempotency.response}->>'messageId')`
        )
      )
      .where(
        and(
          account.scope === "account" &&
            account.billingOwnerUserId !== undefined
            ? and(
                eq(
                  organizationMailSendIdempotency.billingUserId,
                  account.billingOwnerUserId
                ),
                sql`${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'scope' = 'account'`
              )
            : and(
                eq(
                  organizationMailSendIdempotency.organizationId,
                  account.organizationId
                ),
                sql`coalesce(${organizationMailSendIdempotency.snapshot}->'billingAccount'->>'scope', 'team') = 'team'`
              ),
          inArray(organizationMailSendIdempotency.status, OPEN_SEND_STATUSES),
          gte(
            organizationMailSendIdempotency.createdAt,
            account.currentPeriodStart
          ),
          lt(
            organizationMailSendIdempotency.createdAt,
            account.currentPeriodEnd
          ),
          isNull(billingCreditUsageEvent.id),
          exclude.mailSendId === undefined
            ? undefined
            : ne(organizationMailSendIdempotency.id, exclude.mailSendId),
          exclude.usageDedupeKey === undefined
            ? undefined
            : ne(
                sql`'mail:outbound:' || ${organizationMailSendIdempotency.organizationId} || ':' || coalesce(${organizationMailSendIdempotency.response}->>'messageId', '')`,
                exclude.usageDedupeKey
              )
        )
      ),
    client
      .select({
        topUp:
          sql`coalesce(${sum(billingCreditUsageEvent.topUpCostMicroCents)}, 0)`.mapWith(
            Number
          ),
      })
      .from(billingCreditUsageEvent)
      .where(
        and(
          getBillingLedgerPeriodFilter(account),
          eq(
            billingCreditUsageEvent.sourceOrganizationId,
            account.organizationId
          )
        )
      ),
  ]);
  const pending = (ai?.cost ?? 0) + (mail?.cost ?? 0);
  // These never spend top-up credits, so they only hold the plan balance.
  const planOnlyPending = (ai?.planOnlyCost ?? 0) + (mail?.planOnlyCost ?? 0);
  const teamPending = (ai?.teamCost ?? 0) + (mail?.teamCost ?? 0);
  const teamTopUpMicroCents = teamUsage?.topUp ?? 0;
  assertBillingMoney(
    usage.chargeableCostMicroCents,
    usage.beyondPlanMicroCents,
    usage.creditAmountMicroCents,
    pending,
    planOnlyPending,
    teamPending,
    teamTopUpMicroCents,
    topUpBalanceMicroCents
  );
  const settledIncludedRemainingMicroCents = Math.max(
    0,
    usage.creditAmountMicroCents -
      Math.max(0, usage.chargeableCostMicroCents - usage.beyondPlanMicroCents)
  );
  const pendingTopUp = Math.max(
    0,
    pending -
      planOnlyPending -
      Math.max(0, settledIncludedRemainingMicroCents - planOnlyPending)
  );
  const includedRemainingMicroCents = Math.max(
    0,
    settledIncludedRemainingMicroCents - pending
  );
  // A team can be kept from using top-up credits, or limited per month.
  const teamCap = settings.overageEnabled
    ? (settings.monthlyOverageLimitMicroCents ?? Number.MAX_SAFE_INTEGER)
    : 0;
  const teamRemaining = Math.max(0, teamCap - teamTopUpMicroCents);
  const settledTopUpRemainingMicroCents = Math.min(
    topUpBalanceMicroCents,
    teamRemaining
  );
  const topUpRemainingMicroCents = Math.max(
    0,
    Math.min(
      topUpBalanceMicroCents - carriedTopUpHolds - pendingTopUp,
      teamRemaining - Math.min(teamPending, pendingTopUp)
    )
  );
  return {
    authorizedCostMicroCents: Math.min(
      Number.MAX_SAFE_INTEGER,
      includedRemainingMicroCents + topUpRemainingMicroCents
    ),
    includedRemainingMicroCents,
    /** The team may not use added credits, or used all it is allowed to. */
    isPlanOnly: teamRemaining === 0,
    pendingAiMicroCents: ai?.cost ?? 0,
    pendingMicroCents: pending,
    settledIncludedRemainingMicroCents,
    /** Without the team limit, for usage that was already admitted. */
    settledTopUpBalanceMicroCents: topUpBalanceMicroCents,
    settledTopUpRemainingMicroCents,
    topUpRemainingMicroCents,
  };
};

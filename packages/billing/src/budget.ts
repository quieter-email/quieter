import type { db } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingCreditUsageEvent,
  billingAccountSettings,
  billingSubscription,
  organizationMailUsageSettings,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import {
  and,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
  sum,
} from "drizzle-orm";

import type { BillingAccount } from "./entitlements.ts";
import {
  INITIAL_OVERAGE_LIMIT_CENTS,
  MAX_OVERAGE_LIMIT_CENTS,
} from "./plans.ts";

export const assertBillingMoney = (...amounts: number[]) => {
  if (amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 0)) {
    throw new RangeError("Billing amounts must be safe nonnegative integers.");
  }
};

export const calculateBillingLiability = (input: {
  costMicroCents: number;
  includedRemainingMicroCents: number;
  overageRemainingMicroCents: number | null;
  authorizedCostMicroCents: number | null;
}) => {
  assertBillingMoney(input.costMicroCents, input.includedRemainingMicroCents);
  if (input.overageRemainingMicroCents !== null) {
    assertBillingMoney(input.overageRemainingMicroCents);
  }
  if (input.authorizedCostMicroCents !== null) {
    assertBillingMoney(input.authorizedCostMicroCents);
  }
  const chargeableCostMicroCents = Math.min(
    input.costMicroCents,
    input.authorizedCostMicroCents ?? Number.MAX_SAFE_INTEGER,
    input.overageRemainingMicroCents === null
      ? Number.MAX_SAFE_INTEGER
      : Math.min(
          Number.MAX_SAFE_INTEGER,
          input.includedRemainingMicroCents + input.overageRemainingMicroCents
        )
  );
  return {
    billableCostMicroCents: Math.max(
      0,
      chargeableCostMicroCents - input.includedRemainingMicroCents
    ),
    chargeableCostMicroCents,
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

const DAY_MS = 86_400_000;

/**
 * Overage is billed after it is used, so an account that never paid a second
 * invoice gets a smaller limit. A renewal starts a new period before its
 * payment settles, so the first one only counts once the subscription stayed
 * active. A second renewal shows that the first was paid.
 */
export const getMaximumOverageCents = async (
  userId: string,
  client: Pick<typeof db, "select">,
  now = new Date()
) => {
  const [renewed] = await client
    .select({ id: billingSubscription.id })
    .from(billingSubscription)
    .where(
      and(
        eq(billingSubscription.userId, userId),
        eq(billingSubscription.scope, "account"),
        eq(billingSubscription.status, "active"),
        or(
          gte(
            billingSubscription.currentPeriodStart,
            sql`${billingSubscription.createdAt} + interval '50 days'`
          ),
          and(
            gte(
              billingSubscription.currentPeriodStart,
              sql`${billingSubscription.createdAt} + interval '20 days'`
            ),
            lt(
              billingSubscription.currentPeriodStart,
              new Date(now.getTime() - 5 * DAY_MS)
            )
          )
        )
      )
    )
    .limit(1);
  return renewed === undefined
    ? INITIAL_OVERAGE_LIMIT_CENTS
    : MAX_OVERAGE_LIMIT_CENTS;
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
      billableCostMicroCents:
        sql`coalesce(${sum(billingCreditUsageEvent.billableCostMicroCents)}, 0)`.mapWith(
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
    billableCostMicroCents: totals?.billableCostMicroCents ?? 0,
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
  const [payerSettings] =
    account.scope === "account" && account.billingOwnerUserId !== undefined
      ? await client
          .select()
          .from(billingAccountSettings)
          .where(eq(billingAccountSettings.userId, account.billingOwnerUserId))
          .limit(1)
      : [];
  const accountPolicy =
    account.scope === "account"
      ? (payerSettings ?? {
          monthlyOverageLimitMicroCents: null,
          overageEnabled: false,
        })
      : settings;
  // Older settings can still say "no limit". The account cap always applies.
  const maximumOverageMicroCents =
    (accountPolicy.overageEnabled && account.billingOwnerUserId !== undefined
      ? await getMaximumOverageCents(account.billingOwnerUserId, client)
      : INITIAL_OVERAGE_LIMIT_CENTS) * 1_000_000;
  const accountSettings = {
    monthlyOverageLimitMicroCents: Math.min(
      accountPolicy.monthlyOverageLimitMicroCents ?? maximumOverageMicroCents,
      maximumOverageMicroCents
    ),
    overageEnabled: accountPolicy.overageEnabled,
  };
  const [[ai], [mail], [teamUsage]] = await Promise.all([
    client
      .select({
        cost: sql`coalesce(${sum(aiCreditReservation.reservedCostMicroCents)}, 0)`.mapWith(
          Number
        ),
        teamCost:
          sql`coalesce(sum(case when ${aiCreditReservation.organizationId} = ${account.organizationId} then ${aiCreditReservation.reservedCostMicroCents} else 0 end), 0)`.mapWith(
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
        teamCost:
          sql`coalesce(sum(case when ${organizationMailSendIdempotency.organizationId} = ${account.organizationId} then ${organizationMailSendIdempotency.estimatedCostMicroCents} else 0 end), 0)`.mapWith(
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
          inArray(organizationMailSendIdempotency.status, [
            "prepared",
            "submitting",
            "accepted",
            "unknown",
          ]),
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
        billable:
          sql`coalesce(${sum(billingCreditUsageEvent.billableCostMicroCents)}, 0)`.mapWith(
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
  const teamPending = (ai?.teamCost ?? 0) + (mail?.teamCost ?? 0);
  assertBillingMoney(
    usage.chargeableCostMicroCents,
    usage.billableCostMicroCents,
    usage.creditAmountMicroCents,
    pending,
    teamPending,
    teamUsage?.billable ?? 0
  );
  const includedBeforeHolds = Math.max(
    0,
    usage.creditAmountMicroCents -
      Math.max(0, usage.chargeableCostMicroCents - usage.billableCostMicroCents)
  );
  const pendingOverage = Math.max(0, pending - includedBeforeHolds);
  const includedRemainingMicroCents = Math.max(
    0,
    includedBeforeHolds - pending
  );
  const limits = [
    {
      existingOverage: usage.billableCostMicroCents,
      heldOverage: pendingOverage,
      settings: accountSettings,
    },
    {
      existingOverage: teamUsage?.billable ?? 0,
      heldOverage: Math.min(teamPending, pendingOverage),
      settings,
    },
  ];
  const settledOverageLimits: number[] = [];
  const availableOverageLimits: number[] = [];
  for (const { existingOverage, heldOverage, settings: policy } of limits) {
    const cap = policy.monthlyOverageLimitMicroCents;
    if (policy.overageEnabled && cap === null) {
      continue;
    }
    const available =
      policy.overageEnabled && cap !== null && Number.isSafeInteger(cap)
        ? Math.max(0, cap - existingOverage)
        : 0;
    settledOverageLimits.push(available);
    availableOverageLimits.push(Math.max(0, available - heldOverage));
  }
  const settledOverageRemainingMicroCents =
    settledOverageLimits.length === 0
      ? null
      : Math.min(...settledOverageLimits);
  const overageRemainingMicroCents =
    availableOverageLimits.length === 0
      ? null
      : Math.min(...availableOverageLimits);
  const authorizedCostMicroCents =
    overageRemainingMicroCents === null
      ? null
      : Math.min(
          Number.MAX_SAFE_INTEGER,
          includedRemainingMicroCents + overageRemainingMicroCents
        );
  return {
    authorizedCostMicroCents,
    includedRemainingMicroCents,
    overageRemainingMicroCents,
    pendingAiMicroCents: ai?.cost ?? 0,
    pendingMicroCents: pending,
    settledIncludedRemainingMicroCents: includedBeforeHolds,
    settledOverageRemainingMicroCents,
  };
};

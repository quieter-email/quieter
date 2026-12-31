import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  billingAccountSettings,
  billingPeriodUsage,
  inboundMailPause,
  organization,
  unpaidIncomingMail,
} from "@quieter/database/schema";
import type { InboundMailPauseReason } from "@quieter/database/schema";
import { and, eq, isNotNull, sql } from "drizzle-orm";

import { getBillingPeriodFilter } from "./budget.ts";
import { scheduleAccountDeadline } from "./deadlines.ts";
import type { BillingAccount } from "./entitlements.ts";
import { PLAN_LIMITS } from "./plans.ts";
import { applyManagedUsageMarkup } from "./ses-pricing.ts";

const MICRO_CENTS_PER_CENT = 1_000_000;
/** Without a plan there is no allowance. These are customer prices as well. */
const UNPAID_WARNING_MICRO_CENTS = 500 * MICRO_CENTS_PER_CENT;
const UNPAID_LIMIT_MICRO_CENTS = 1000 * MICRO_CENTS_PER_CENT;
/** The payer hears about it once this share of everything available is used. */
const WARNING_SHARE = 0.6;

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

type IncomingMailBudget = Awaited<ReturnType<typeof getIncomingMailBudget>>;

export const isIncomingMailLow = (budget: IncomingMailBudget) =>
  budget.allowanceMicroCents -
    budget.allowanceRemainingMicroCents +
    budget.chargedMicroCents >=
  (budget.allowanceMicroCents + budget.limitMicroCents) * WARNING_SHARE;

/**
 * Whether a message changed what has to happen to a payer's incoming mail. Most
 * messages do not, so nothing else is written for them.
 */
export const needsIncomingMailCheck = (
  before: IncomingMailBudget,
  message: { chargedMicroCents: number; costMicroCents: number }
) => {
  const beyondAllowance = Math.max(
    0,
    message.costMicroCents - before.allowanceRemainingMicroCents
  );
  const after = {
    ...before,
    allowanceRemainingMicroCents: Math.max(
      0,
      before.allowanceRemainingMicroCents - message.costMicroCents
    ),
    chargedMicroCents: before.chargedMicroCents + message.chargedMicroCents,
  };
  const isUsedUp =
    after.allowanceRemainingMicroCents === 0 &&
    (message.chargedMicroCents < beyondAllowance ||
      message.chargedMicroCents >= before.limitRemainingMicroCents);
  return isUsedUp || (isIncomingMailLow(after) && !isIncomingMailLow(before));
};

/** Teams without a payer are on a bill of their own. */
export const getBillSubjectId = (team: {
  billingOwnerUserId: string | null;
  id: string;
}) => team.billingOwnerUserId ?? `team:${team.id}`;

/**
 * Counts mail that no plan pays for. Only the first message and the ones that
 * cross a limit ask for a look at the bill. The first also covers plans that
 * ended without an event, or before due dates existed.
 */
export const recordUnpaidIncomingMail = async (
  transaction: DatabaseTransaction,
  input: { sesCostMicroCents: number; subjectId: string }
) => {
  const costMicroCents = applyManagedUsageMarkup({
    sesCostUsdMicroCents: input.sesCostMicroCents,
  });
  const [unpaid] = await transaction
    .insert(unpaidIncomingMail)
    .values({ costMicroCents, subjectId: input.subjectId })
    .onConflictDoUpdate({
      set: {
        costMicroCents: sql`${unpaidIncomingMail.costMicroCents} + excluded."costMicroCents"`,
      },
      target: unpaidIncomingMail.subjectId,
    })
    .returning({ total: unpaidIncomingMail.costMicroCents });
  const total = unpaid?.total ?? 0;
  if (total === costMicroCents) {
    await scheduleAccountDeadline(transaction, {
      kind: "plan",
      subjectId: input.subjectId,
    });
  }
  if (
    [UNPAID_WARNING_MICRO_CENTS, UNPAID_LIMIT_MICRO_CENTS].some(
      (limit) => total >= limit && total - costMicroCents < limit
    )
  ) {
    await scheduleAccountDeadline(transaction, {
      kind: "incomingMail",
      subjectId: input.subjectId,
    });
  }
};

export const getUnpaidIncomingMailState = async (
  subjectId: string,
  client: Pick<typeof db, "select">
) => {
  const [unpaid] = await client
    .select({ costMicroCents: unpaidIncomingMail.costMicroCents })
    .from(unpaidIncomingMail)
    .where(eq(unpaidIncomingMail.subjectId, subjectId));
  const costMicroCents = unpaid?.costMicroCents ?? 0;
  if (costMicroCents >= UNPAID_LIMIT_MICRO_CENTS) {
    return "stopped" as const;
  }
  return costMicroCents >= UNPAID_WARNING_MICRO_CENTS
    ? ("low" as const)
    : ("ok" as const);
};

export const isIncomingMailStopped = async (
  payerUserId: string,
  reason: InboundMailPauseReason
) => {
  const [stopped] = await db
    .select({ organizationId: inboundMailPause.organizationId })
    .from(inboundMailPause)
    .innerJoin(
      organization,
      eq(organization.id, inboundMailPause.organizationId)
    )
    .where(
      and(
        eq(organization.billingOwnerUserId, payerUserId),
        eq(inboundMailPause.reason, reason),
        isNotNull(inboundMailPause.pausedAt)
      )
    )
    .limit(1);
  return stopped !== undefined;
};

export const updateIncomingMailLimit = async (input: {
  limitCents: number;
  userId: string;
}) => {
  const values = {
    incomingMailLimitCents: input.limitCents,
    updatedAt: new Date(),
  };
  await db.transaction(async (transaction) => {
    await transaction
      .insert(billingAccountSettings)
      .values({ ...values, userId: input.userId })
      .onConflictDoUpdate({
        set: values,
        target: billingAccountSettings.userId,
      });
    await scheduleAccountDeadline(transaction, {
      kind: "incomingMail",
      subjectId: input.userId,
    });
  });
};

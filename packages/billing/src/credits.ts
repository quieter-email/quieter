import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingAccountSettings,
  member,
  billingCreditUsageEvent,
  billingPeriodUsage,
  billingSubscription,
  organization,
  user,
} from "@quieter/database/schema";
import type { BillingUsageCategory } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  isNotNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import {
  assertBillingMoney,
  calculateBillingLiability,
  getBillingBudget,
  getBillingPeriodFilter,
} from "./budget.ts";
import { scheduleAccountDeadline } from "./deadlines.ts";
import type { BillingAccount } from "./entitlements.ts";
import {
  getIncomingMailBudget,
  needsIncomingMailCheck,
} from "./incoming-mail.ts";
import {
  getBillingExternalIdentity,
  getPolarApiOrganizationId,
} from "./polar-config.ts";

const BILLING_CREDIT_USAGE_EVENT_NAME = "credit-usage";
const MICROCENTS_PER_CENT = 1_000_000;

export const BILLING_USAGE_KINDS = [
  "aiChat",
  "aiMemory",
  "dictation",
  "replySuggestion",
  "semanticSearch",
  "searchPreparation",
  "mailAction",
  "autoLabel",
  "importance",
  "usefulDetails",
  "verificationCode",
  "reminderSuggestion",
  "inboundMail",
  "outboundMail",
  "other",
] as const;

export type BillingUsageKind = (typeof BILLING_USAGE_KINDS)[number];

const sanitizePolarEventMetadata = (
  metadata: Record<string, string | number | boolean>
) =>
  Object.fromEntries(
    Object.entries(metadata).filter(
      ([key, value]) =>
        value !== "" &&
        !key.startsWith("recovery") &&
        key !== "mailboxId" &&
        key !== "mailHistoryRunId"
    )
  );

export const createPolarCreditUsageEvent = (input: {
  account: Pick<BillingAccount, "externalCustomerId">;
  billableCostMicroCents: number;
  category: BillingUsageCategory;
  costMicroCents: number;
  createdAt: Date;
  eventId: string;
  metadata: Record<string, string | number | boolean>;
}) => ({
  externalCustomerId: input.account.externalCustomerId,
  externalId: `credit-usage:${input.eventId}`,
  metadata: {
    ...sanitizePolarEventMetadata(input.metadata),
    ...(typeof input.metadata.usageKind === "string" &&
    input.metadata.usageKind.startsWith("olderMail/")
      ? { usageKind: input.metadata.usageKind.slice("olderMail/".length) }
      : {}),
    billableCostCents: input.billableCostMicroCents / MICROCENTS_PER_CENT,
    category: input.category,
    creditUsageEventId: input.eventId,
    credits: input.costMicroCents / MICROCENTS_PER_CENT,
    totalCostCents: input.costMicroCents / MICROCENTS_PER_CENT,
  },
  name: BILLING_CREDIT_USAGE_EVENT_NAME,
  organizationId: getPolarApiOrganizationId(),
  timestamp: input.createdAt,
});

export const lockBillingAccount = async (
  account: Pick<
    BillingAccount,
    "organizationId" | "billingOwnerUserId" | "scope"
  > &
    Partial<
      Pick<
        BillingAccount,
        "providerSubscriptionId" | "currentPeriodStart" | "currentPeriodEnd"
      >
    >,
  transaction: DatabaseTransaction,
  options: { admission?: boolean } = {}
) => {
  if (account.scope === "account" && account.billingOwnerUserId === undefined) {
    throw new Error("The billing account payer is unavailable.");
  }
  if (account.billingOwnerUserId !== undefined) {
    const [payer] = await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, account.billingOwnerUserId))
      // Rows that only refer to the payer, such as a sign-in, need not wait.
      .for("no key update");
    if (payer === undefined) {
      throw new Error("The billing account payer is unavailable.");
    }
  }
  const [team] = await transaction
    .select({
      billingOwnerUserId: organization.billingOwnerUserId,
      closingAt: organization.billingDeletionRequestedAt,
    })
    .from(organization)
    .where(eq(organization.id, account.organizationId))
    .for("no key update");
  if (
    options.admission === true &&
    (team === undefined ||
      (account.billingOwnerUserId !== undefined &&
        team.billingOwnerUserId !== account.billingOwnerUserId))
  ) {
    throw new Error("The team's billing account changed. Please try again.");
  }
  if (options.admission === true) {
    if (team?.closingAt !== null && team?.closingAt !== undefined) {
      throw new Error("This team is closing and cannot start new usage.");
    }
    if (
      account.scope === "account" &&
      account.billingOwnerUserId !== undefined
    ) {
      const [settings] = await transaction
        .select({ closingAt: billingAccountSettings.deletionRequestedAt })
        .from(billingAccountSettings)
        .where(eq(billingAccountSettings.userId, account.billingOwnerUserId))
        .limit(1);
      const [owner] = await transaction
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.organizationId, account.organizationId),
            eq(member.userId, account.billingOwnerUserId),
            sql`'owner' = any(string_to_array(${member.role}, ','))`
          )
        )
        .limit(1);
      const [subscription] =
        account.providerSubscriptionId === undefined
          ? []
          : await transaction
              .select()
              .from(billingSubscription)
              .where(
                and(
                  eq(
                    billingSubscription.providerSubscriptionId,
                    account.providerSubscriptionId
                  ),
                  eq(billingSubscription.userId, account.billingOwnerUserId),
                  eq(billingSubscription.scope, "account")
                )
              )
              .limit(1);
      const now = new Date();
      if (
        subscription === undefined ||
        account.currentPeriodStart === undefined ||
        account.currentPeriodEnd === undefined ||
        account.currentPeriodStart > now ||
        account.currentPeriodEnd <= now ||
        subscription.currentPeriodStart.getTime() !==
          account.currentPeriodStart.getTime() ||
        subscription.currentPeriodEnd.getTime() !==
          account.currentPeriodEnd.getTime() ||
        (subscription.status !== "active" && subscription.status !== "trialing")
      ) {
        throw new Error(
          "The billing period is not confirmed. Please try again."
        );
      }
      if (
        owner === undefined ||
        (settings?.closingAt !== null && settings?.closingAt !== undefined)
      ) {
        throw new Error("The team's billing account is unavailable.");
      }
    }
  }
  return team;
};

export const ledgerUsageKind = sql<string>`replace(${billingCreditUsageEvent.metadata}->>'usageKind', 'olderMail/', '')`;

export const billingCreditUsageKind = sql<BillingUsageKind>`case
    when ${and(eq(billingCreditUsageEvent.category, "mail"), eq(sql`${billingCreditUsageEvent.metadata}->>'direction'`, "inbound"))} then 'inboundMail'
    when ${and(eq(billingCreditUsageEvent.category, "mail"), eq(sql`${billingCreditUsageEvent.metadata}->>'direction'`, "outbound"))} then 'outboundMail'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "importance"))} then 'importance'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "autoLabel"))} then 'autoLabel'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "aiMemory"))} then 'aiMemory'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "mailAction"))} then 'mailAction'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "usefulDetails"))} then 'usefulDetails'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "verificationCode"))} then 'verificationCode'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "reminderSuggestion"))} then 'reminderSuggestion'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "dictation"))} then 'dictation'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "replySuggestion"))} then 'replySuggestion'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "semanticSearch"))} then 'semanticSearch'
    when ${and(eq(billingCreditUsageEvent.category, "ai"), eq(ledgerUsageKind, "searchPreparation"))} then 'searchPreparation'
    when ${eq(billingCreditUsageEvent.category, "ai")} then 'aiChat'
    else 'other'
  end`;

export const customerUsageTotal = sql`coalesce(sum(case
  when ${billingCreditUsageEvent.metadata}->>'mailHistoryRunId' is not null
    then ${billingCreditUsageEvent.chargeableCostMicroCents}
  else ${billingCreditUsageEvent.costMicroCents}
end), 0)`.mapWith(Number);

/** Whether a new request can still be paid from the plan or from added credits. */
export const hasUsageBalance = async (account: BillingAccount) => {
  const budget = await getBillingBudget(account, db);
  return (
    budget.settledIncludedRemainingMicroCents +
      budget.settledTopUpRemainingMicroCents >
    0
  );
};

const getUsageKind = (
  category: BillingUsageCategory,
  kind: string
): BillingUsageKind => {
  if (category === "ai") {
    return BILLING_USAGE_KINDS.find((known) => known === kind) ?? "aiChat";
  }
  if (category === "mail" && kind === "inbound") {
    return "inboundMail";
  }
  return category === "mail" && kind === "outbound" ? "outboundMail" : "other";
};

const createUsageTotal = () => ({
  beyondPlanMicroCents: 0,
  chargeableCostMicroCents: 0,
  costMicroCents: 0,
  kinds: new Map<BillingUsageKind, number>(),
});

export const getBillingCreditUsage = async (
  account: BillingAccount,
  client: Pick<typeof db, "select"> = db
) => {
  if (account.scope === "account" && account.billingOwnerUserId === undefined) {
    throw new Error("The billing account payer is unavailable.");
  }
  const rows = await client
    .select({
      beyondPlanMicroCents: billingPeriodUsage.beyondPlanMicroCents,
      category: billingPeriodUsage.category,
      chargeableCostMicroCents: billingPeriodUsage.chargeableCostMicroCents,
      costMicroCents: billingPeriodUsage.costMicroCents,
      kind: billingPeriodUsage.kind,
      organizationId: billingPeriodUsage.organizationId,
      organizationName: organization.name,
    })
    .from(billingPeriodUsage)
    .leftJoin(
      organization,
      eq(organization.id, billingPeriodUsage.organizationId)
    )
    .where(getBillingPeriodFilter(account));
  const total = createUsageTotal();
  const teams = new Map<string, typeof total & { organizationName: string }>();
  for (const row of rows) {
    const team = teams.get(row.organizationId) ?? {
      ...createUsageTotal(),
      organizationName: row.organizationName ?? "Deleted team",
    };
    teams.set(row.organizationId, team);
    const olderMail = row.kind.startsWith("olderMail/");
    const kind = getUsageKind(
      row.category,
      row.kind.replace(/^olderMail\//u, "")
    );
    // The plan covers incoming mail up to its own allowance, outside the balance.
    const costMicroCents =
      olderMail || kind === "inboundMail"
        ? row.chargeableCostMicroCents
        : row.costMicroCents;
    for (const target of [total, team]) {
      target.beyondPlanMicroCents += row.beyondPlanMicroCents;
      target.chargeableCostMicroCents += row.chargeableCostMicroCents;
      target.costMicroCents += costMicroCents;
      target.kinds.set(kind, (target.kinds.get(kind) ?? 0) + costMicroCents);
    }
  }
  const getBreakdown = (kinds: typeof total.kinds) =>
    [...kinds].map(([kind, costMicroCents]) => ({ costMicroCents, kind }));

  return {
    beyondPlanMicroCents: total.beyondPlanMicroCents,
    breakdown: getBreakdown(total.kinds),
    chargeableCostMicroCents: total.chargeableCostMicroCents,
    costMicroCents: total.costMicroCents,
    creditAmountMicroCents: account.creditAmountCents * MICROCENTS_PER_CENT,
    organizations: [...teams].map(([organizationId, team]) => ({
      beyondPlanMicroCents: team.beyondPlanMicroCents,
      breakdown: getBreakdown(team.kinds),
      costMicroCents: team.costMicroCents,
      organizationId,
      organizationName: team.organizationName,
    })),
  };
};

const currentActiveSubscriptionUnreportedUsageFilter = and(
  or(
    and(
      isNotNull(billingCreditUsageEvent.externalCustomerId),
      or(
        eq(billingCreditUsageEvent.userId, billingSubscription.userId),
        and(
          isNull(billingCreditUsageEvent.userId),
          eq(billingCreditUsageEvent.scope, "team"),
          eq(
            billingCreditUsageEvent.organizationId,
            billingSubscription.organizationId
          )
        )
      ),
      eq(
        billingCreditUsageEvent.externalCustomerId,
        sql`case when ${billingSubscription.scope} = 'account'
          then ${getBillingExternalIdentity("user", "")} || ${billingSubscription.userId}
          else ${getBillingExternalIdentity("organization", "")} || coalesce(${billingSubscription.organizationId}, ${billingSubscription.metadata}->>'quieterOrganizationId') end`
      )
    ),
    and(
      isNull(billingCreditUsageEvent.externalCustomerId),
      eq(billingCreditUsageEvent.scope, "team"),
      or(
        isNull(billingCreditUsageEvent.userId),
        eq(billingCreditUsageEvent.userId, billingSubscription.userId)
      ),
      eq(
        billingSubscription.organizationId,
        billingCreditUsageEvent.organizationId
      )
    )
  ),
  inArray(billingSubscription.plan, ["managed", "pro"]),
  inArray(billingSubscription.status, ["active", "trialing"]),
  gte(
    billingCreditUsageEvent.createdAt,
    billingSubscription.currentPeriodStart
  ),
  or(
    lt(billingCreditUsageEvent.createdAt, billingSubscription.currentPeriodEnd),
    and(
      eq(billingSubscription.status, "active"),
      eq(billingSubscription.cancelAtPeriodEnd, false),
      lte(billingSubscription.currentPeriodEnd, sql`now()`)
    )
  )
);

export const createPolarAccountUsageEvent = (input: {
  externalCustomerId: string;
  eventId: string;
  createdAt: Date;
  billableCostMicroCents: number;
}) => {
  assertBillingMoney(input.billableCostMicroCents);
  return {
    externalCustomerId: input.externalCustomerId,
    externalId: `account-usage:${input.eventId}`,
    metadata: {
      billableMicroCents: input.billableCostMicroCents,
      creditUsageEventId: input.eventId,
    },
    name: "account-usage",
    organizationId: getPolarApiOrganizationId(),
    timestamp: input.createdAt,
  };
};

const billingReportBufferMs = 60_000;

export const reportBillingCreditUsageEvent = async (eventId: string) => {
  const [row] = await db
    .select()
    .from(billingCreditUsageEvent)
    .where(eq(billingCreditUsageEvent.id, eventId))
    .limit(1);
  if (row === undefined) {
    throw new Error("The billing usage event is unavailable.");
  }
  if (row.polarEventReportedAt !== null) {
    return {
      polarEventDeferredReason: row.polarEventDeferredReason,
      polarEventReportedAt: row.polarEventReportedAt,
    };
  }
  const now = new Date();
  if (
    row.liabilityWrittenOffAt !== null ||
    (row.scope === "account" && row.billableCostMicroCents === 0)
  ) {
    return { polarEventDeferredReason: null, polarEventReportedAt: null };
  }
  let periodEnd: Date | null = null;
  const defer = async (reason: "closed_period" | "unconfirmed_period") => {
    await db
      .update(billingCreditUsageEvent)
      .set({
        polarEventDeferredAt: new Date(),
        polarEventDeferredReason: reason,
      })
      .where(
        and(
          eq(billingCreditUsageEvent.id, row.id),
          isNull(billingCreditUsageEvent.polarEventReportedAt)
        )
      );
    return { polarEventDeferredReason: reason, polarEventReportedAt: null };
  };
  if (row.scope === "account") {
    const [subscription] =
      row.providerSubscriptionId === null
        ? []
        : await db
            .select()
            .from(billingSubscription)
            .where(
              and(
                eq(
                  billingSubscription.providerSubscriptionId,
                  row.providerSubscriptionId
                ),
                row.userId === null
                  ? sql`false`
                  : eq(billingSubscription.userId, row.userId),
                eq(billingSubscription.scope, "account")
              )
            )
            .limit(1);
    const closed =
      (subscription !== undefined &&
        row.billingPeriodStart !== null &&
        subscription.currentPeriodStart.getTime() !==
          row.billingPeriodStart.getTime()) ||
      (subscription?.currentPeriodEnd ?? row.billingPeriodEnd ?? now) <= now;
    const confirmed =
      subscription !== undefined &&
      row.billingPeriodStart !== null &&
      row.billingPeriodEnd !== null &&
      subscription.currentPeriodStart.getTime() ===
        row.billingPeriodStart.getTime() &&
      subscription.currentPeriodStart <= now &&
      subscription.currentPeriodEnd > now &&
      row.createdAt >= row.billingPeriodStart &&
      row.createdAt < subscription.currentPeriodEnd &&
      (subscription.status === "active" || subscription.status === "trialing");
    if (closed || !confirmed) {
      return await defer(closed ? "closed_period" : "unconfirmed_period");
    }
    periodEnd = subscription.currentPeriodEnd;
  } else {
    const [eligible] = await db
      .select({ periodEnd: billingSubscription.currentPeriodEnd })
      .from(billingCreditUsageEvent)
      .innerJoin(
        billingSubscription,
        currentActiveSubscriptionUnreportedUsageFilter
      )
      .where(
        and(
          eq(billingCreditUsageEvent.id, row.id),
          gt(billingSubscription.currentPeriodEnd, now)
        )
      )
      .orderBy(asc(billingSubscription.currentPeriodEnd))
      .limit(1);
    if (eligible === undefined) {
      return await defer("closed_period");
    }
    ({ periodEnd } = eligible);
  }
  if (periodEnd.getTime() <= Date.now() + billingReportBufferMs) {
    return await defer("unconfirmed_period");
  }
  const externalCustomerId =
    row.externalCustomerId ??
    (row.scope === "team" && row.organizationId !== null
      ? getBillingExternalIdentity("organization", row.organizationId)
      : null);
  if (externalCustomerId === null) {
    throw new Error("The usage reporting destination is unavailable.");
  }
  const { ingestPolarEvents } = await import("./polar.ts");
  if (periodEnd.getTime() <= Date.now() + billingReportBufferMs) {
    return await defer("unconfirmed_period");
  }
  const [attempt] = await db
    .update(billingCreditUsageEvent)
    .set({
      polarEventAttemptedAt: sql`coalesce(${billingCreditUsageEvent.polarEventAttemptedAt}, now())`,
    })
    .where(
      and(
        eq(billingCreditUsageEvent.id, row.id),
        eq(
          billingCreditUsageEvent.billableCostMicroCents,
          row.billableCostMicroCents
        ),
        isNull(billingCreditUsageEvent.polarEventReportedAt),
        isNull(billingCreditUsageEvent.liabilityWrittenOffAt)
      )
    )
    .returning({ id: billingCreditUsageEvent.id });
  if (attempt === undefined) {
    return { polarEventDeferredReason: null, polarEventReportedAt: null };
  }
  if (periodEnd.getTime() <= Date.now() + billingReportBufferMs) {
    return await defer("unconfirmed_period");
  }
  const ingested = await ingestPolarEvents(
    [
      row.scope === "account"
        ? createPolarAccountUsageEvent({
            billableCostMicroCents: row.billableCostMicroCents,
            createdAt: row.createdAt,
            eventId: row.id,
            externalCustomerId,
          })
        : createPolarCreditUsageEvent({
            account: { externalCustomerId },
            billableCostMicroCents: row.billableCostMicroCents,
            category: row.category,
            costMicroCents:
              row.metadata?.mailHistoryRunId === undefined
                ? row.costMicroCents
                : (row.chargeableCostMicroCents ?? 0),
            createdAt: row.createdAt,
            eventId: row.id,
            metadata: row.metadata ?? {},
          }),
    ],
    { notAfter: new Date(periodEnd.getTime() - billingReportBufferMs) }
  );
  if (!ingested) {
    return await defer("unconfirmed_period");
  }
  await db
    .update(billingCreditUsageEvent)
    .set({
      polarEventDeferredAt: null,
      polarEventDeferredReason: null,
      polarEventReportedAt: now,
    })
    .where(eq(billingCreditUsageEvent.id, row.id));
  return { polarEventDeferredReason: null, polarEventReportedAt: now };
};

export const recordBillingCreditUsage = async (
  input: {
    account: BillingAccount;
    aiReservationId?: string;
    category: BillingUsageCategory;
    costMicroCents: number;
    createdAt?: Date;
    dedupeKey: string;
    metadata?: Record<string, string | number | boolean>;
  },
  outerTransaction?: DatabaseTransaction
) => {
  assertBillingMoney(input.costMicroCents);
  const persist = async (transaction: DatabaseTransaction) => {
    let { account } = input;
    const metadata = { ...input.metadata };
    let historyLimitMicroCents: number | undefined;
    let historyTopUpMicroCents = 0;
    if (
      input.aiReservationId !== undefined &&
      account.billingOwnerUserId === undefined
    ) {
      const [identity] = await transaction
        .select({ billingUserId: aiCreditReservation.billingUserId })
        .from(aiCreditReservation)
        .where(
          and(
            eq(aiCreditReservation.id, input.aiReservationId),
            eq(aiCreditReservation.organizationId, account.organizationId)
          )
        )
        .limit(1);
      account = {
        ...account,
        billingOwnerUserId: identity?.billingUserId ?? undefined,
      };
    }
    const funding = await lockBillingAccount(account, transaction);
    let isIncludedOnly = input.account.includedOnly === true;
    if (input.aiReservationId !== undefined) {
      const [reservation] = await transaction
        .select({
          account: aiCreditReservation.account,
          billingUserId: aiCreditReservation.billingUserId,
          mailHistoryRunId: aiCreditReservation.mailHistoryRunId,
          mailboxId: aiCreditReservation.mailboxId,
          reservedCostMicroCents: aiCreditReservation.reservedCostMicroCents,
          status: aiCreditReservation.status,
        })
        .from(aiCreditReservation)
        .where(
          and(
            eq(aiCreditReservation.id, input.aiReservationId),
            eq(aiCreditReservation.organizationId, input.account.organizationId)
          )
        )
        .for("update");
      if (
        reservation === undefined ||
        reservation.status === "released" ||
        (reservation.account?.billingOwnerUserId ??
          reservation.billingUserId ??
          undefined) !== account.billingOwnerUserId
      ) {
        throw new Error("The AI billing reservation is unavailable.");
      }
      if (reservation.mailboxId !== null) {
        metadata.mailboxId = reservation.mailboxId;
      }
      if (reservation.mailHistoryRunId !== null) {
        if (
          reservation.account === null ||
          input.dedupeKey !== `ai:reservation:${input.aiReservationId}`
        ) {
          throw new Error("The older mail reservation is unavailable.");
        }
        historyLimitMicroCents = reservation.reservedCostMicroCents;
        historyTopUpMicroCents =
          reservation.account.topUpReservedMicroCents ?? 0;
        metadata.mailHistoryRunId = reservation.mailHistoryRunId;
        // Keep history separate in the per-kind totals so customer usage
        // excludes any cost above the approved amount.
        metadata.usageKind = `olderMail/${metadata.usageKind}`;
      }
      if (reservation.account !== null) {
        isIncludedOnly = reservation.account.includedOnly === true;
        account = {
          ...reservation.account,
          authorizedCostMicroCents:
            reservation.account.authorizedCostMicroCents === undefined
              ? reservation.reservedCostMicroCents
              : reservation.account.authorizedCostMicroCents,
          currentPeriodEnd: new Date(reservation.account.currentPeriodEnd),
          currentPeriodStart: new Date(reservation.account.currentPeriodStart),
        };
      }
      await transaction
        .update(aiCreditReservation)
        .set({ status: "settled" })
        .where(eq(aiCreditReservation.id, input.aiReservationId));
    }
    const [existingEvent] = await transaction
      .select({
        billableCostMicroCents: billingCreditUsageEvent.billableCostMicroCents,
        category: billingCreditUsageEvent.category,
        chargeableCostMicroCents:
          billingCreditUsageEvent.chargeableCostMicroCents,
        costMicroCents: billingCreditUsageEvent.costMicroCents,
        createdAt: billingCreditUsageEvent.createdAt,
        externalCustomerId: billingCreditUsageEvent.externalCustomerId,
        id: billingCreditUsageEvent.id,
        metadata: billingCreditUsageEvent.metadata,
        organizationId: billingCreditUsageEvent.organizationId,
        polarEventDeferredReason:
          billingCreditUsageEvent.polarEventDeferredReason,
        polarEventReportedAt: billingCreditUsageEvent.polarEventReportedAt,
      })
      .from(billingCreditUsageEvent)
      .where(eq(billingCreditUsageEvent.dedupeKey, input.dedupeKey))
      .limit(1);

    if (existingEvent !== undefined) {
      const externalCustomerId =
        existingEvent.externalCustomerId ??
        (existingEvent.organizationId === null
          ? null
          : getBillingExternalIdentity(
              "organization",
              existingEvent.organizationId
            ));
      if (externalCustomerId === null) {
        throw new Error("The usage reporting destination is unavailable.");
      }
      return {
        billableCostMicroCents: existingEvent.billableCostMicroCents,
        category: existingEvent.category,
        chargeableCostMicroCents:
          existingEvent.chargeableCostMicroCents ??
          existingEvent.costMicroCents,
        costMicroCents: existingEvent.costMicroCents,
        createdAt: existingEvent.createdAt,
        eventId: existingEvent.id,
        externalCustomerId,
        metadata: existingEvent.metadata ?? {},
        polarEventDeferredReason: existingEvent.polarEventDeferredReason,
        polarEventReportedAt: existingEvent.polarEventReportedAt,
      };
    }

    const budget = await getBillingBudget(account, transaction, {
      usageDedupeKey: input.dedupeKey,
    });
    let defaultAuthorization = 0;
    const incoming =
      input.category === "mail" && input.metadata?.direction === "inbound"
        ? await getIncomingMailBudget(account, transaction)
        : null;
    if (incoming !== null) {
      defaultAuthorization = Math.min(
        Math.max(
          0,
          input.costMicroCents - incoming.allowanceRemainingMicroCents
        ),
        incoming.limitRemainingMicroCents
      );
    } else if (input.category !== "ai") {
      defaultAuthorization = input.costMicroCents;
    }
    if (
      account.scope === "account" &&
      account.authorizedCostMicroCents === undefined &&
      input.aiReservationId === undefined
    ) {
      const [owner] = await transaction
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.organizationId, account.organizationId),
            account.billingOwnerUserId === undefined
              ? sql`false`
              : eq(member.userId, account.billingOwnerUserId),
            sql`'owner' = any(string_to_array(${member.role}, ','))`
          )
        )
        .limit(1);
      const [settings] =
        account.billingOwnerUserId === undefined
          ? []
          : await transaction
              .select({ closingAt: billingAccountSettings.deletionRequestedAt })
              .from(billingAccountSettings)
              .where(
                eq(billingAccountSettings.userId, account.billingOwnerUserId)
              )
              .limit(1);
      if (
        owner === undefined ||
        funding?.billingOwnerUserId !== account.billingOwnerUserId ||
        funding?.closingAt !== null ||
        (settings?.closingAt !== null && settings?.closingAt !== undefined)
      ) {
        defaultAuthorization = 0;
      }
    }
    // What admission held stays payable, so lowering the team limit while a
    // request runs cannot make it free. Holds of other requests stay untouched.
    const isAdmitted = account.authorizedCostMicroCents !== undefined;
    let topUpRemainingMicroCents = isIncludedOnly
      ? 0
      : Math.max(
          budget.topUpRemainingMicroCents,
          Math.min(
            account.topUpReservedMicroCents ?? 0,
            budget.unheldTopUpMicroCents
          )
        );
    if (historyLimitMicroCents !== undefined) {
      topUpRemainingMicroCents = Math.min(
        historyTopUpMicroCents,
        topUpRemainingMicroCents
      );
    }
    const { chargeableCostMicroCents, topUpCostMicroCents } =
      calculateBillingLiability({
        authorizedCostMicroCents:
          historyLimitMicroCents ?? (isAdmitted ? null : defaultAuthorization),
        costMicroCents: input.costMicroCents,
        includedRemainingMicroCents: budget.includedRemainingMicroCents,
        topUpRemainingMicroCents,
      });
    const createdAt = input.createdAt ?? new Date();
    const [event] = await transaction
      .insert(billingCreditUsageEvent)
      .values({
        // Usage is never invoiced afterwards. Older events can still be billable.
        billableCostMicroCents: 0,
        billingPeriodEnd: account.currentPeriodEnd,
        billingPeriodStart: account.currentPeriodStart,
        category: input.category,
        chargeableCostMicroCents,
        costMicroCents: input.costMicroCents,
        createdAt,
        dedupeKey: input.dedupeKey,
        externalCustomerId: account.externalCustomerId,
        id: crypto.randomUUID(),
        metadata,
        organizationId: input.account.organizationId,
        providerSubscriptionId: account.providerSubscriptionId ?? null,
        scope: account.scope ?? "team",
        sourceOrganizationId: account.organizationId,
        topUpCostMicroCents,
        userId: account.billingOwnerUserId ?? null,
      })
      .onConflictDoNothing({ target: billingCreditUsageEvent.dedupeKey })
      .returning({
        id: billingCreditUsageEvent.id,
      });
    if (
      incoming !== null &&
      account.billingOwnerUserId !== undefined &&
      needsIncomingMailCheck(incoming, {
        chargedMicroCents: chargeableCostMicroCents,
        costMicroCents: input.costMicroCents,
      })
    ) {
      await scheduleAccountDeadline(transaction, {
        kind: "incomingMail",
        subjectId: account.billingOwnerUserId,
      });
    }
    // Mail from strangers never charges a card.
    if (incoming === null && chargeableCostMicroCents > 0) {
      const [low] = await transaction
        .select({ userId: billingAccountSettings.userId })
        .from(billingAccountSettings)
        .where(
          and(
            eq(billingAccountSettings.userId, account.billingOwnerUserId ?? ""),
            eq(billingAccountSettings.autoTopUpEnabled, true),
            sql`least(${billingAccountSettings.autoTopUpThresholdCents}, ${billingAccountSettings.autoTopUpAmountCents}) * 1000000::bigint > ${
              budget.settledIncludedRemainingMicroCents +
              budget.unheldTopUpMicroCents -
              chargeableCostMicroCents
            }`
          )
        );
      if (low !== undefined) {
        await scheduleAccountDeadline(transaction, {
          kind: "autoTopUp",
          subjectId: low.userId,
        });
      }
    }

    return {
      billableCostMicroCents: 0,
      category: input.category,
      chargeableCostMicroCents,
      costMicroCents: input.costMicroCents,
      createdAt,
      eventId: event?.id ?? null,
      externalCustomerId: account.externalCustomerId,
      metadata,
      polarEventDeferredReason: null,
      polarEventReportedAt: null,
    };
  };
  const result =
    outerTransaction === undefined
      ? await db.transaction(persist)
      : await persist(outerTransaction);

  // Operational recovery defers reporting until its outer transaction commits.
  if (outerTransaction !== undefined) {
    return result;
  }

  if (result.eventId !== null && result.polarEventReportedAt === null) {
    try {
      const reporting = await reportBillingCreditUsageEvent(result.eventId);
      return { ...result, ...reporting };
    } catch (error) {
      reportError(error, { operation: "billing:polar-usage-sync" });
    }
  }
  return result;
};

export const syncUnreportedBillingCreditUsage = async (
  input: { limit?: number } = {}
) => {
  const limit = input.limit ?? 100;
  const rows = await db
    .select({ id: billingCreditUsageEvent.id })
    .from(billingCreditUsageEvent)
    .where(
      and(
        isNull(billingCreditUsageEvent.polarEventReportedAt),
        isNull(billingCreditUsageEvent.liabilityWrittenOffAt),
        or(
          eq(billingCreditUsageEvent.scope, "team"),
          gt(billingCreditUsageEvent.billableCostMicroCents, 0)
        ),
        or(
          isNull(billingCreditUsageEvent.polarEventDeferredAt),
          eq(
            billingCreditUsageEvent.polarEventDeferredReason,
            "unconfirmed_period"
          )
        )
      )
    )
    .orderBy(
      asc(
        sql`coalesce(${billingCreditUsageEvent.polarEventDeferredAt}, ${billingCreditUsageEvent.createdAt})`
      )
    )
    .limit(limit);
  let synced = 0;
  for (const row of rows) {
    const result = await reportBillingCreditUsageEvent(row.id);
    if (result.polarEventReportedAt !== null) {
      synced += 1;
    }
  }
  return { remaining: rows.length === limit, synced };
};

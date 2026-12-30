import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import {
  billingAccountSettings,
  billingSubscription,
  billingTopUp,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { getBillingBudget, getTopUpLedgerMicroCents } from "./budget.ts";
import { scheduleAccountDeadline } from "./deadlines.ts";
import { getAccountBillingEntitlement } from "./entitlements.ts";
import type { BillingAccount } from "./entitlements.ts";
import {
  AUTO_TOP_UPS_PER_DAY,
  getTopUpLimitCents,
  TOP_UP_AMOUNTS_CENTS,
} from "./plans.ts";
import { getBillingExternalIdentity } from "./polar-config.ts";
import { getPolarClient, isPolarChargeRefused } from "./polar.ts";

const DAY_MS = 86_400_000;
const TOP_UP_METADATA = "quieterTopUpId";
const ENVIRONMENT_METADATA = "quieterEnvironment";
/** A charge that got no answer is looked up again after this long. */
const CHARGE_RETRY_MS = 5 * 60_000;
/** Refunds and disputes can follow a payment for about this long. */
const ORDER_LOOKBACK_DAYS = 120;

export const areTopUpsConfigured = () =>
  (serverEnv.POLAR_PRODUCT_CREDITS_ID ?? "") !== "";
export const areAutoTopUpsConfigured = () =>
  areTopUpsConfigured() && serverEnv.POLAR_AUTO_TOP_UP_ENABLED === true;

const getCreditsProductId = () => {
  const id = serverEnv.POLAR_PRODUCT_CREDITS_ID ?? "";
  if (id === "") {
    throw new ORPCError("BAD_REQUEST", {
      message: "Adding credits is not available yet.",
    });
  }
  return id;
};

const lockPayer = async (transaction: DatabaseTransaction, userId: string) => {
  const [payer] = await transaction
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .for("no key update");
  return payer !== undefined;
};

/** Paid renewals of the current plan. The newest one counts once it had time to fail. */
const countPaidRenewals = async (
  client: Pick<typeof db, "select">,
  userId: string,
  now: Date
) => {
  const [subscription] = await client
    .select({
      createdAt: billingSubscription.createdAt,
      currentPeriodStart: billingSubscription.currentPeriodStart,
    })
    .from(billingSubscription)
    .where(
      and(
        eq(billingSubscription.userId, userId),
        eq(billingSubscription.scope, "account"),
        eq(billingSubscription.status, "active")
      )
    )
    .orderBy(asc(billingSubscription.createdAt))
    .limit(1);
  if (subscription === undefined) {
    return 0;
  }
  const { createdAt, currentPeriodStart } = subscription;
  const renewals = Math.floor(
    (currentPeriodStart.getTime() - createdAt.getTime() + 10 * DAY_MS) /
      (30 * DAY_MS)
  );
  const isNewestUnsettled =
    now.getTime() - currentPeriodStart.getTime() < 5 * DAY_MS;
  return Math.max(0, renewals - (isNewestUnsettled ? 1 : 0));
};

const getRecentTopUps = async (
  client: Pick<typeof db, "select">,
  input: { kind?: "auto"; now: Date; userId: string; windowMs: number }
) => {
  const [recent] = await client
    .select({
      cents: sql`coalesce(sum(${billingTopUp.amountCents}), 0)`.mapWith(Number),
      count: sql`count(*)`.mapWith(Number),
    })
    .from(billingTopUp)
    .where(
      and(
        eq(billingTopUp.userId, input.userId),
        input.kind === undefined
          ? undefined
          : eq(billingTopUp.kind, input.kind),
        inArray(billingTopUp.status, ["paid", "held"]),
        // A checkout can be paid long after it was opened.
        gte(
          sql`coalesce(${billingTopUp.paidAt}, ${billingTopUp.createdAt})`,
          sql.param(
            new Date(input.now.getTime() - input.windowMs),
            billingTopUp.createdAt
          )
        )
      )
    );
  return { cents: recent?.cents ?? 0, count: recent?.count ?? 0 };
};

const getSettings = async (
  client: Pick<typeof db, "select">,
  userId: string
) => {
  const [settings] = await client
    .select()
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, userId))
    .limit(1);
  return settings;
};

/** Automatic charges need one purchase the customer completed at checkout. */
const hasBoughtOnce = async (
  client: Pick<typeof db, "select">,
  userId: string
) => {
  const purchases = await client
    .select({ id: billingTopUp.id })
    .from(billingTopUp)
    .where(
      and(
        eq(billingTopUp.userId, userId),
        eq(billingTopUp.kind, "manual"),
        eq(billingTopUp.status, "paid")
      )
    )
    .limit(1);
  return purchases.length > 0;
};

export const getTopUpOverview = async (userId: string, now = new Date()) => {
  const [ledger, boughtOnce, settings, renewals, recent, history] =
    await Promise.all([
      getTopUpLedgerMicroCents(userId, db),
      hasBoughtOnce(db, userId),
      getSettings(db, userId),
      countPaidRenewals(db, userId, now),
      getRecentTopUps(db, { now, userId, windowMs: 30 * DAY_MS }),
      db
        .select({
          amountCents: billingTopUp.amountCents,
          createdAt: billingTopUp.createdAt,
          id: billingTopUp.id,
          kind: billingTopUp.kind,
          reversedCents: billingTopUp.reversedCents,
          status: billingTopUp.status,
        })
        .from(billingTopUp)
        .where(
          and(
            eq(billingTopUp.userId, userId),
            inArray(billingTopUp.status, ["paid", "held"])
          )
        )
        .orderBy(desc(billingTopUp.createdAt))
        .limit(10),
    ]);
  return {
    auto: {
      amountCents: settings?.autoTopUpAmountCents ?? null,
      enabled: settings?.autoTopUpEnabled ?? false,
      isAvailable: areAutoTopUpsConfigured() && boughtOnce,
      isOffered: areAutoTopUpsConfigured(),
      monthlyLimitCents: settings?.autoTopUpMonthlyLimitCents ?? null,
      thresholdCents: settings?.autoTopUpThresholdCents ?? null,
    },
    balanceCents: Math.max(0, ledger) / 1_000_000,
    history,
    isAvailable: areTopUpsConfigured(),
    isBlocked: (settings?.topUpsBlockedAt ?? null) !== null,
    monthlyLimitCents: getTopUpLimitCents(renewals),
    /** Credits refunded or disputed after they were spent. */
    owedCents: Math.max(0, -ledger) / 1_000_000,
    remainingThisMonthCents: Math.max(
      0,
      getTopUpLimitCents(renewals) - recent.cents
    ),
  };
};

const assertCanBuy = async (
  transaction: DatabaseTransaction,
  input: { amountCents: number; now: Date; userId: string }
) => {
  const settings = await getSettings(transaction, input.userId);
  if (
    settings?.deletionRequestedAt !== null &&
    settings?.deletionRequestedAt !== undefined
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This billing account is closing.",
    });
  }
  if (
    settings?.topUpsBlockedAt !== null &&
    settings?.topUpsBlockedAt !== undefined
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Adding credits is paused for this account. Contact support to turn it back on.",
    });
  }
  const limitCents = getTopUpLimitCents(
    await countPaidRenewals(transaction, input.userId, input.now)
  );
  const recent = await getRecentTopUps(transaction, {
    now: input.now,
    userId: input.userId,
    windowMs: 30 * DAY_MS,
  });
  if (recent.cents + input.amountCents > limitCents) {
    throw new ORPCError("FORBIDDEN", {
      message: `You can add up to $${limitCents / 100} of credits in 30 days. The limit rises as your plan renews. Contact support if you need more now.`,
    });
  }
};

export const createTopUpCheckout = async (input: {
  amountCents: number;
  customerEmail: string;
  returnUrl: string;
  userId: string;
}) => {
  const productId = getCreditsProductId();
  const entitlement = await getAccountBillingEntitlement(input.userId);
  if (entitlement.hasUnlimitedAccess || !entitlement.hasAccess) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a plan before you add credits.",
    });
  }
  const now = new Date();
  const id = crypto.randomUUID();
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, input.userId);
    await assertCanBuy(transaction, { ...input, now });
    await transaction.insert(billingTopUp).values({
      amountCents: input.amountCents,
      createdAt: now,
      id,
      kind: "manual",
      status: "pending",
      updatedAt: now,
      userId: input.userId,
    });
  });
  const url = new URL(input.returnUrl);
  url.searchParams.set("topUp", id);
  const polar = await getPolarClient();
  const checkout = await polar.checkouts.create(
    {
      allow_discount_codes: false,
      customer_email: input.customerEmail,
      external_customer_id: getBillingExternalIdentity("user", input.userId),
      metadata: {
        [ENVIRONMENT_METADATA]:
          serverEnv.QUIETER_DEPLOYMENT_ENV ?? "production",
        [TOP_UP_METADATA]: id,
      },
      // A price set here cannot be changed by the buyer.
      prices: {
        [productId]: [
          {
            amount_type: "fixed",
            price_amount: input.amountCents,
            price_currency: "usd",
          },
        ],
      },
      products: [productId],
      return_url: input.returnUrl,
      success_url: url.href,
    },
    { timeout: 15 }
  );
  await db
    .update(billingTopUp)
    .set({ checkoutId: checkout.id, updatedAt: new Date() })
    .where(eq(billingTopUp.id, id));
  return { checkoutUrl: checkout.url };
};

export const topUpOrderSchema = z.object({
  currency: z.string(),
  customer: z.object({ external_id: z.string().nullish() }),
  id: z.string().min(1),
  metadata: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean()])
  ),
  net_amount: z.number().int().nonnegative(),
  refunded_amount: z.number().int().nonnegative(),
  status: z.string(),
  total_amount: z.number().int().nonnegative(),
});

type TopUpOrder = z.infer<typeof topUpOrderSchema>;

const getOrderTopUpId = (metadata: TopUpOrder["metadata"]) => {
  const id = metadata[TOP_UP_METADATA];
  return typeof id === "string" &&
    metadata[ENVIRONMENT_METADATA] ===
      (serverEnv.QUIETER_DEPLOYMENT_ENV ?? "production")
    ? id
    : null;
};

/** The part of the credits a refund takes back. */
const getReversedCents = (amountCents: number, order: TopUpOrder) =>
  Math.min(
    amountCents,
    order.net_amount === 0
      ? amountCents
      : Math.ceil((amountCents * order.refunded_amount) / order.net_amount)
  );

/** Repeating the event cannot fix these, so they are reported and not retried. */
const reportMismatch = (message: string) => {
  reportError(new Error(message), { operation: "billing:top-up-mismatch" });
};

const blockTopUps = async (
  transaction: DatabaseTransaction,
  userId: string,
  now: Date
) => {
  await transaction
    .insert(billingAccountSettings)
    .values({ topUpsBlockedAt: now, updatedAt: now, userId })
    .onConflictDoUpdate({
      set: { autoTopUpEnabled: false, topUpsBlockedAt: now, updatedAt: now },
      target: billingAccountSettings.userId,
    });
};

/**
 * Applies the state of an order at the billing provider. Safe to repeat and to
 * run out of order, because it always reads the whole order.
 */
export const syncTopUpOrder = async (
  order: TopUpOrder,
  now = new Date(),
  isDisputed = false
) => {
  const id = getOrderTopUpId(order.metadata);
  if (id === null) {
    return { status: "pending" as const };
  }
  if (
    order.status !== "paid" &&
    order.status !== "partially_refunded" &&
    order.status !== "refunded"
  ) {
    return { status: "pending" as const };
  }
  return await db.transaction(async (transaction) => {
    const [found] = await transaction
      .select({ userId: billingTopUp.userId })
      .from(billingTopUp)
      .where(eq(billingTopUp.id, id));
    if (found === undefined) {
      reportMismatch("A paid top-up has no matching purchase.");
      return { status: "pending" as const };
    }
    const hasPayer = await lockPayer(transaction, found.userId);
    const [topUp] = await transaction
      .select()
      .from(billingTopUp)
      .where(eq(billingTopUp.id, id))
      .for("update");
    if (
      topUp === undefined ||
      order.customer.external_id !==
        getBillingExternalIdentity("user", topUp.userId) ||
      order.currency.toLowerCase() !== "usd" ||
      // Tax is on top of the price or part of it, depending on the country.
      (order.net_amount !== topUp.amountCents &&
        order.total_amount !== topUp.amountCents) ||
      (topUp.orderId !== null && topUp.orderId !== order.id)
    ) {
      reportMismatch("A paid top-up does not match its purchase.");
      return { status: "pending" as const };
    }
    const reversedCents = getReversedCents(topUp.amountCents, order);
    const isNew = topUp.status === "pending" || topUp.status === "failed";
    let { status } = topUp;
    if (isNew) {
      const [recent, renewals, settings] = [
        await getRecentTopUps(transaction, {
          now,
          userId: topUp.userId,
          windowMs: 30 * DAY_MS,
        }),
        await countPaidRenewals(transaction, topUp.userId, now),
        await getSettings(transaction, topUp.userId),
      ];
      // Several checkouts can be opened first and paid later, past the limit.
      const isOverLimit =
        recent.cents + topUp.amountCents > getTopUpLimitCents(renewals);
      status =
        !hasPayer ||
        isOverLimit ||
        (settings?.deletionRequestedAt ?? null) !== null ||
        (settings?.topUpsBlockedAt ?? null) !== null
          ? "held"
          : "paid";
    }
    await transaction
      .update(billingTopUp)
      .set({
        // In the same step, so disputed credits can never be spent in between.
        disputedAt: topUp.disputedAt ?? (isDisputed ? now : null),
        orderId: order.id,
        paidAt: topUp.paidAt ?? now,
        reversedCents: Math.max(topUp.reversedCents, reversedCents),
        status,
        // Taken under the lock. A review compares against this time.
        updatedAt: new Date(),
      })
      .where(eq(billingTopUp.id, id));
    if (isNew && status === "paid") {
      // Incoming mail that ran out of credits can start again.
      await scheduleAccountDeadline(transaction, {
        kind: "incomingMail",
        subjectId: topUp.userId,
      });
    }
    if (isDisputed && topUp.disputedAt === null && hasPayer) {
      // Also here, so a failure further on cannot leave automatic charges on.
      await blockTopUps(transaction, topUp.userId, now);
    }
    if (isNew && status === "held") {
      if (hasPayer) {
        await blockTopUps(transaction, topUp.userId, now);
      }
      reportError(new Error("A paid top-up is held for review."), {
        operation: "billing:top-up-held",
      });
    }
    return { status };
  });
};

export const topUpDisputeSchema = z.object({
  order_id: z.string().min(1),
  status: z.string(),
});

/** One account must not hold up the others. */
const attempt = async (run: () => Promise<void>) => {
  try {
    await run();
  } catch (error) {
    reportError(error, { operation: "billing:auto-top-up" });
  }
};

const listDisputes = async (orderId: string) => {
  const polar = await getPolarClient();
  const { items } = await polar.disputes.list(
    { limit: 100, order_id: [orderId] },
    { timeout: 10 }
  );
  return items;
};

const isAnyOpenOrLost = (disputes: { status: string }[]) =>
  disputes.some(({ status }) => status !== "won");

/** Disputed credits stop counting at once, and only a won dispute returns them. */
export const syncTopUpDispute = async (
  dispute: z.infer<typeof topUpDisputeSchema>,
  now = new Date()
) => {
  const polar = await getPolarClient();
  const order = await polar.orders.get(dispute.order_id, { timeout: 10 });
  const id = getOrderTopUpId(order.metadata);
  if (id === null) {
    // Plan payments are disputed too. Their subscription events cover those.
    return;
  }
  // The dispute can arrive before the payment it belongs to.
  const known = await listDisputes(dispute.order_id);
  await syncTopUpOrder(
    topUpOrderSchema.parse(order),
    now,
    isAnyOpenOrLost(known.length === 0 ? [dispute] : known)
  );
  await db.transaction(async (transaction) => {
    const matches = and(
      eq(billingTopUp.id, id),
      eq(billingTopUp.orderId, dispute.order_id)
    );
    const [purchase] = await transaction
      .select({ userId: billingTopUp.userId })
      .from(billingTopUp)
      .where(matches);
    const hasPayer =
      purchase !== undefined && (await lockPayer(transaction, purchase.userId));
    const [found] = await transaction
      .select()
      .from(billingTopUp)
      .where(matches)
      .for("update");
    if (found === undefined) {
      reportMismatch("A disputed top-up has no matching purchase.");
      return;
    }
    // Events can arrive out of order. Read under the lock, the newest state wins.
    const current = await listDisputes(dispute.order_id);
    const isDisputed = isAnyOpenOrLost(
      current.length === 0 ? [dispute] : current
    );
    if (isDisputed && found.disputedAt !== null) {
      // Already applied. Support may have released the account since then.
      return;
    }
    const changedAt = new Date();
    const settings = await getSettings(transaction, found.userId);
    // Nobody can use credits that come back to a deleted or closing account.
    const isRefundDue =
      !isDisputed &&
      found.status === "paid" &&
      (!hasPayer || (settings?.deletionRequestedAt ?? null) !== null);
    await transaction
      .update(billingTopUp)
      .set({
        disputedAt: isDisputed ? changedAt : null,
        status: isRefundDue ? "held" : found.status,
        updatedAt: changedAt,
      })
      .where(matches);
    if (isRefundDue) {
      reportError(
        new Error("A won dispute left credits on a closed account."),
        { operation: "billing:top-up-held" }
      );
    }
    if (isDisputed && hasPayer) {
      await blockTopUps(transaction, found.userId, changedAt);
    }
  });
};

/** Applies payments and refunds whose event never arrived. */
const reconcileTopUpOrders = async (now: Date) => {
  const polar = await getPolarClient();
  for await (const item of polar.orders.iterList(
    {
      created_after: new Date(
        now.getTime() - ORDER_LOOKBACK_DAYS * DAY_MS
      ).toISOString(),
      limit: 100,
      product_id: getCreditsProductId(),
      status: ["paid", "partially_refunded", "refunded"],
    },
    { timeout: 10 }
  )) {
    await attempt(async () => {
      const order = topUpOrderSchema.parse(item);
      const id = getOrderTopUpId(order.metadata);
      if (id === null) {
        return;
      }
      const [topUp] = await db
        .select()
        .from(billingTopUp)
        .where(eq(billingTopUp.id, id));
      if (
        topUp === undefined ||
        topUp.status === "pending" ||
        topUp.status === "failed" ||
        getReversedCents(topUp.amountCents, order) > topUp.reversedCents
      ) {
        await syncTopUpOrder(order);
      }
    });
  }
};

/**
 * Finds disputes whose event never arrived. Only a change is applied, so a
 * payment that support released is not blocked again.
 */
const reconcileTopUpDisputes = async () => {
  const polar = await getPolarClient();
  const disputes = new Map<string, { order_id: string; status: string }[]>();
  for await (const { order_id, status } of polar.disputes.iterList(
    { limit: 100 },
    { timeout: 10 }
  )) {
    disputes.set(order_id, [
      ...(disputes.get(order_id) ?? []),
      { order_id, status },
    ]);
  }
  if (disputes.size === 0) {
    return;
  }
  const topUps = await db
    .select({
      disputedAt: billingTopUp.disputedAt,
      orderId: billingTopUp.orderId,
    })
    .from(billingTopUp)
    .where(inArray(billingTopUp.orderId, [...disputes.keys()]));
  for (const { disputedAt, orderId } of topUps) {
    const found = disputes.get(orderId ?? "") ?? [];
    const [first] = found;
    if (
      first !== undefined &&
      isAnyOpenOrLost(found) !== (disputedAt !== null)
    ) {
      // oxlint-disable-next-line no-await-in-loop -- Missed disputes are rare.
      await attempt(async () => {
        await syncTopUpDispute(first);
      });
    }
  }
};

/** Once an hour, picks up everything the provider never told us about. */
export const reconcileTopUps = async (now = new Date()) => {
  if (!areTopUpsConfigured()) {
    return;
  }
  const { allowed } = await consumeRateLimit({
    key: "billing:top-ups-reconcile",
    limit: 1,
    windowMs: 3_600_000,
  });
  if (!allowed) {
    return;
  }
  await attempt(async () => {
    await reconcileTopUpOrders(now);
  });
  await reconcileTopUpDisputes();
};

/** Runs when the buyer returns, so credits do not wait for the webhook. */
export const confirmTopUp = async (input: { id: string; userId: string }) => {
  const [topUp] = await db
    .select()
    .from(billingTopUp)
    .where(
      and(eq(billingTopUp.id, input.id), eq(billingTopUp.userId, input.userId))
    );
  if (topUp === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "This purchase is unavailable.",
    });
  }
  if (topUp.status === "pending" && topUp.checkoutId !== null) {
    const polar = await getPolarClient();
    const { items } = await polar.orders.list(
      { checkout_id: topUp.checkoutId, limit: 1 },
      { timeout: 10 }
    );
    if (items[0] !== undefined) {
      const { status } = await syncTopUpOrder(topUpOrderSchema.parse(items[0]));
      return { amountCents: topUp.amountCents, status };
    }
  }
  return { amountCents: topUp.amountCents, status: topUp.status };
};

export const updateAutoTopUp = async (input: {
  amountCents: number;
  enabled: boolean;
  monthlyLimitCents: number;
  thresholdCents: number;
  userId: string;
}) => {
  if (!input.enabled) {
    await db
      .update(billingAccountSettings)
      .set({ autoTopUpEnabled: false, updatedAt: new Date() })
      .where(eq(billingAccountSettings.userId, input.userId));
    return;
  }
  if (!areAutoTopUpsConfigured()) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Automatic top-ups are not available yet.",
    });
  }
  const now = new Date();
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, input.userId);
    if (!(await hasBoughtOnce(transaction, input.userId))) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Add credits once yourself before you turn this on.",
      });
    }
    const settings = await getSettings(transaction, input.userId);
    if ((settings?.topUpsBlockedAt ?? null) !== null) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Adding credits is paused for this account. Contact support to turn it back on.",
      });
    }
    if (input.monthlyLimitCents < input.amountCents) {
      throw new ORPCError("BAD_REQUEST", {
        message: "The monthly maximum must cover at least one top-up.",
      });
    }
    // One top-up must be enough, or a single drop would charge the card twice.
    if (input.amountCents < input.thresholdCents) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Add at least as much as the amount that starts a top-up.",
      });
    }
    const values = {
      autoTopUpAmountCents: input.amountCents,
      autoTopUpEnabled: true,
      autoTopUpMonthlyLimitCents: input.monthlyLimitCents,
      autoTopUpThresholdCents: input.thresholdCents,
      updatedAt: now,
    };
    await transaction
      .insert(billingAccountSettings)
      .values({ ...values, userId: input.userId })
      .onConflictDoUpdate({
        set: values,
        target: billingAccountSettings.userId,
      });
  });
};

/** The account that pays, while its plan runs and it still belongs to a team. */
const getAutoTopUpAccount = async (userId: string) => {
  const { account } = await getAccountBillingEntitlement(userId);
  if (account === null) {
    return null;
  }
  const [team] = await db
    .select({ id: organization.id })
    .from(organization)
    .innerJoin(
      member,
      and(eq(member.organizationId, organization.id), eq(member.userId, userId))
    )
    .where(eq(organization.billingOwnerUserId, userId))
    .limit(1);
  return team === undefined ? null : account;
};

/** What to charge right now, or null. Asked for the claim and again for the charge. */
const getDueTopUpCents = async (
  transaction: DatabaseTransaction,
  account: BillingAccount,
  input: { now: Date; userId: string }
) => {
  const { now, userId } = input;
  const settings = await getSettings(transaction, userId);
  const amountCents = settings?.autoTopUpAmountCents ?? 0;
  if (settings?.autoTopUpEnabled !== true || amountCents <= 0) {
    return null;
  }
  // Credits refunded after they were spent are not paid back with the saved card.
  if ((await getTopUpLedgerMicroCents(userId, transaction)) < 0) {
    return null;
  }
  // A team limit must not look like an empty account. Running requests only hold
  // credits for a moment, so they do not count either.
  const budget = await getBillingBudget(
    { ...account, organizationId: "" },
    transaction
  );
  if (
    budget.settledIncludedRemainingMicroCents +
      budget.settledTopUpRemainingMicroCents >=
    (settings.autoTopUpThresholdCents ?? 0) * 1_000_000
  ) {
    return null;
  }
  const [today, month] = [
    await getRecentTopUps(transaction, {
      kind: "auto",
      now,
      userId,
      windowMs: DAY_MS,
    }),
    await getRecentTopUps(transaction, {
      kind: "auto",
      now,
      userId,
      windowMs: 30 * DAY_MS,
    }),
  ];
  if (
    today.count >= AUTO_TOP_UPS_PER_DAY ||
    month.cents + amountCents > (settings.autoTopUpMonthlyLimitCents ?? 0)
  ) {
    return null;
  }
  try {
    await assertCanBuy(transaction, { amountCents, now, userId });
  } catch (error) {
    if (error instanceof ORPCError) {
      return null;
    }
    throw error;
  }
  return amountCents;
};

const stopAutoTopUp = async (topUp: { id: string; userId: string }) => {
  const now = new Date();
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, topUp.userId);
    await transaction
      .update(billingTopUp)
      .set({ failureNoticeDueAt: now, status: "failed", updatedAt: now })
      .where(
        and(eq(billingTopUp.id, topUp.id), eq(billingTopUp.status, "pending"))
      );
    await transaction
      .update(billingAccountSettings)
      .set({ autoTopUpEnabled: false, updatedAt: now })
      .where(eq(billingAccountSettings.userId, topUp.userId));
  });
};

/** Tells the customer about a refused charge. An email that fails goes out later. */
const reportRefusedTopUps = async (
  notifyFailure: (email: string) => Promise<unknown>
) => {
  const refused = await db
    .select({ email: user.email, id: billingTopUp.id })
    .from(billingTopUp)
    .leftJoin(user, eq(user.id, billingTopUp.userId))
    .where(isNotNull(billingTopUp.failureNoticeDueAt))
    .orderBy(asc(billingTopUp.failureNoticeDueAt))
    .limit(20);
  for (const { email, id } of refused) {
    // oxlint-disable-next-line no-await-in-loop -- Refused charges are rare.
    await attempt(async () => {
      if (email !== null) {
        await notifyFailure(email);
      }
      await db
        .update(billingTopUp)
        .set({ failureNoticeDueAt: null })
        .where(eq(billingTopUp.id, id));
    });
  }
};

/** Settings and usage can change after the claim, so nothing old is charged. */
const isStillDue = async (
  topUp: typeof billingTopUp.$inferSelect,
  now: Date
) => {
  const account = await getAutoTopUpAccount(topUp.userId);
  return await db.transaction(async (transaction) => {
    await lockPayer(transaction, topUp.userId);
    const amountCents =
      account === null
        ? null
        : await getDueTopUpCents(transaction, account, {
            now,
            userId: topUp.userId,
          });
    if (amountCents === topUp.amountCents) {
      return true;
    }
    await transaction
      .update(billingTopUp)
      .set({ status: "failed", updatedAt: now })
      .where(
        and(eq(billingTopUp.id, topUp.id), eq(billingTopUp.status, "pending"))
      );
    return false;
  });
};

const createDraftOrder = async (topUp: typeof billingTopUp.$inferSelect) => {
  const [subscription] = await db
    .select({ customerId: billingSubscription.providerCustomerId })
    .from(billingSubscription)
    .where(
      and(
        eq(billingSubscription.userId, topUp.userId),
        eq(billingSubscription.scope, "account"),
        inArray(billingSubscription.status, ["active", "trialing"])
      )
    )
    .orderBy(desc(billingSubscription.currentPeriodEnd))
    .limit(1);
  const customerId = subscription?.customerId ?? "";
  if (customerId === "") {
    throw new Error("The billing account has no customer to charge.");
  }
  const polar = await getPolarClient();
  const draft = await polar.orders.create(
    {
      amount: topUp.amountCents,
      currency: "usd",
      customer_id: customerId,
      metadata: {
        [ENVIRONMENT_METADATA]:
          serverEnv.QUIETER_DEPLOYMENT_ENV ?? "production",
        [TOP_UP_METADATA]: topUp.id,
      },
      product_id: getCreditsProductId(),
    },
    { timeout: 15 }
  );
  // Only the stored draft is ever charged.
  const [stored] = await db
    .update(billingTopUp)
    .set({ orderId: draft.id })
    .where(
      and(
        eq(billingTopUp.id, topUp.id),
        eq(billingTopUp.status, "pending"),
        isNull(billingTopUp.orderId)
      )
    )
    .returning({ orderId: billingTopUp.orderId });
  return stored?.orderId ?? null;
};

/**
 * Charges the saved card for one claimed top-up. A draft order costs nothing and
 * can only be charged once, so a repeat after a lost answer never charges twice.
 */
const chargeAutoTopUp = async (
  topUp: typeof billingTopUp.$inferSelect,
  now: Date
) => {
  try {
    const polar = await getPolarClient();
    if (topUp.orderId !== null) {
      const current = await polar.orders.get(topUp.orderId, { timeout: 10 });
      if (current.status === "void") {
        await stopAutoTopUp(topUp);
        return;
      }
      if (current.status !== "draft") {
        await syncTopUpOrder(topUpOrderSchema.parse(current));
        return;
      }
    }
    if (topUp.orderId === null && !(await isStillDue(topUp, now))) {
      // A plan that ended since the claim leaves nobody to draft an order for.
      return;
    }
    const orderId = topUp.orderId ?? (await createDraftOrder(topUp));
    // Checked again, because creating the draft takes a while and costs nothing.
    if (orderId === null || !(await isStillDue(topUp, now))) {
      return;
    }
    const order = await polar.orders.finalize(orderId, {}, { timeout: 30 });
    await syncTopUpOrder(topUpOrderSchema.parse(order));
  } catch (error) {
    if (!isPolarChargeRefused(error)) {
      throw error;
    }
    reportError(error, { operation: "billing:auto-top-up-refused" });
    await stopAutoTopUp(topUp);
  }
};

/** Claims one automatic top-up when the balance is below the chosen amount. */
const claimAutoTopUp = async (userId: string, now: Date) => {
  const account = await getAutoTopUpAccount(userId);
  if (account === null) {
    return;
  }
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, userId);
    const amountCents = await getDueTopUpCents(transaction, account, {
      now,
      userId,
    });
    if (amountCents === null) {
      return;
    }
    await transaction
      .insert(billingTopUp)
      .values({
        amountCents,
        createdAt: now,
        id: crypto.randomUUID(),
        kind: "auto",
        status: "pending",
        // Due for its first attempt at once.
        updatedAt: new Date(now.getTime() - CHARGE_RETRY_MS),
        userId,
      })
      .onConflictDoNothing();
  });
};

/** One pass over accounts with automatic top-ups. Called by mail maintenance. */
export const runAutoTopUps = async (input: {
  notifyFailure: (email: string) => Promise<unknown>;
  now?: Date;
}) => {
  if (!areAutoTopUpsConfigured()) {
    return;
  }
  const now = input.now ?? new Date();
  const accounts = await db
    .select({ userId: billingAccountSettings.userId })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.autoTopUpEnabled, true));
  for (const { userId } of accounts) {
    // oxlint-disable-next-line no-await-in-loop -- Each account takes its own locks.
    await attempt(async () => {
      await claimAutoTopUp(userId, now);
    });
  }
  const isDue = and(
    eq(billingTopUp.kind, "auto"),
    eq(billingTopUp.status, "pending"),
    lte(billingTopUp.updatedAt, new Date(now.getTime() - CHARGE_RETRY_MS))
  );
  // The longest untouched go first, so failing ones cannot hold up the rest.
  const pending = await db
    .select({ id: billingTopUp.id })
    .from(billingTopUp)
    .where(isDue)
    .orderBy(asc(billingTopUp.updatedAt))
    .limit(20);
  for (const { id } of pending) {
    // oxlint-disable-next-line no-await-in-loop -- Charges run one at a time.
    await attempt(async () => {
      const [topUp] = await db
        .update(billingTopUp)
        .set({ updatedAt: now })
        .where(and(eq(billingTopUp.id, id), isDue))
        .returning();
      if (topUp !== undefined) {
        await chargeAutoTopUp(topUp, now);
      }
    });
  }
  await reportRefusedTopUps(input.notifyFailure);
};

export const topUpAmountSchema = z
  .number()
  .int()
  .refine((value) => TOP_UP_AMOUNTS_CENTS.some((amount) => amount === value));

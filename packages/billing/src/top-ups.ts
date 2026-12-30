import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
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
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getBillingBudget, getTopUpBalanceMicroCents } from "./budget.ts";
import { getAccountBillingEntitlement } from "./entitlements.ts";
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
    .for("update");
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
        gte(
          billingTopUp.createdAt,
          new Date(input.now.getTime() - input.windowMs)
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
  const [balance, boughtOnce, settings, renewals, recent, history] =
    await Promise.all([
      getTopUpBalanceMicroCents(userId, db),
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
    balanceCents: balance / 1_000_000,
    history,
    isAvailable: areTopUpsConfigured(),
    isBlocked: (settings?.topUpsBlockedAt ?? null) !== null,
    monthlyLimitCents: getTopUpLimitCents(renewals),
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
  customer: z.object({ external_id: z.string().nullish() }),
  id: z.string().min(1),
  metadata: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean()])
  ),
  net_amount: z.number().int().nonnegative(),
  product_id: z.string().nullable(),
  refunded_amount: z.number().int().nonnegative(),
  status: z.string(),
  total_amount: z.number().int().nonnegative(),
});

type TopUpOrder = z.infer<typeof topUpOrderSchema>;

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
export const syncTopUpOrder = async (order: TopUpOrder, now = new Date()) => {
  const id = order.metadata[TOP_UP_METADATA];
  if (
    typeof id !== "string" ||
    order.metadata[ENVIRONMENT_METADATA] !==
      (serverEnv.QUIETER_DEPLOYMENT_ENV ?? "production")
  ) {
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
    await lockPayer(transaction, found.userId);
    const [topUp] = await transaction
      .select()
      .from(billingTopUp)
      .where(eq(billingTopUp.id, id))
      .for("update");
    if (
      topUp === undefined ||
      order.product_id !== getCreditsProductId() ||
      order.customer.external_id !==
        getBillingExternalIdentity("user", topUp.userId) ||
      order.total_amount < topUp.amountCents ||
      (topUp.orderId !== null && topUp.orderId !== order.id)
    ) {
      reportMismatch("A paid top-up does not match its purchase.");
      return { status: "pending" as const };
    }
    const reversedCents = Math.min(
      topUp.amountCents,
      order.net_amount === 0
        ? topUp.amountCents
        : Math.ceil(
            (topUp.amountCents * order.refunded_amount) / order.net_amount
          )
    );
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
        isOverLimit || (settings?.topUpsBlockedAt ?? null) !== null
          ? "held"
          : "paid";
    }
    await transaction
      .update(billingTopUp)
      .set({
        orderId: order.id,
        paidAt: topUp.paidAt ?? now,
        reversedCents: Math.max(topUp.reversedCents, reversedCents),
        status,
        updatedAt: now,
      })
      .where(eq(billingTopUp.id, id));
    if (isNew && status === "held") {
      await blockTopUps(transaction, topUp.userId, now);
      reportError(new Error("A paid top-up is held for review."), {
        operation: "billing:top-up-held",
      });
    }
    return { status };
  });
};

export const topUpDisputeSchema = z.object({
  order_id: z.string().min(1),
  status: z.enum([
    "early_warning",
    "lost",
    "needs_response",
    "prevented",
    "under_review",
    "won",
  ]),
});

/** Disputed credits stop counting at once, and only a won dispute returns them. */
export const syncTopUpDispute = async (
  dispute: z.infer<typeof topUpDisputeSchema>,
  now = new Date()
) => {
  await db.transaction(async (transaction) => {
    const [found] = await transaction
      .select({ id: billingTopUp.id, userId: billingTopUp.userId })
      .from(billingTopUp)
      .where(eq(billingTopUp.orderId, dispute.order_id));
    if (found === undefined) {
      // Plan payments are disputed too. Their subscription events cover those.
      return;
    }
    await lockPayer(transaction, found.userId);
    await transaction
      .update(billingTopUp)
      .set({
        disputedAt: dispute.status === "won" ? null : now,
        updatedAt: now,
      })
      .where(eq(billingTopUp.id, found.id));
    if (dispute.status !== "won") {
      await blockTopUps(transaction, found.userId, now);
    }
  });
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

/** Turned off after the claim. An order that may have been charged is kept. */
const stopUnchargedTopUp = async (topUp: typeof billingTopUp.$inferSelect) => {
  if (topUp.orderId !== null) {
    const polar = await getPolarClient();
    const order = await polar.orders.get(topUp.orderId, { timeout: 10 });
    if (order.status !== "draft") {
      await syncTopUpOrder(topUpOrderSchema.parse(order));
      return;
    }
  }
  await db
    .update(billingTopUp)
    .set({ status: "failed", updatedAt: new Date() })
    .where(
      and(eq(billingTopUp.id, topUp.id), eq(billingTopUp.status, "pending"))
    );
};

const stopAutoTopUp = async (topUp: { id: string; userId: string }) => {
  const now = new Date();
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, topUp.userId);
    await transaction
      .update(billingTopUp)
      .set({ status: "failed", updatedAt: now })
      .where(
        and(eq(billingTopUp.id, topUp.id), eq(billingTopUp.status, "pending"))
      );
    await transaction
      .update(billingAccountSettings)
      .set({ autoTopUpEnabled: false, updatedAt: now })
      .where(eq(billingAccountSettings.userId, topUp.userId));
  });
};

/**
 * Charges the saved card for one claimed top-up. A draft order costs nothing and
 * can only be charged once, so a repeat after a lost answer never charges twice.
 */
const chargeAutoTopUp = async (
  topUp: typeof billingTopUp.$inferSelect,
  notifyFailure: (email: string) => Promise<unknown>
) => {
  const settings = await getSettings(db, topUp.userId);
  if (
    settings?.autoTopUpEnabled !== true ||
    settings.topUpsBlockedAt !== null ||
    settings.deletionRequestedAt !== null
  ) {
    await stopUnchargedTopUp(topUp);
    return;
  }
  const polar = await getPolarClient();
  let { orderId } = topUp;
  if (orderId === null) {
    const [subscription] = await db
      .select({ customerId: billingSubscription.providerCustomerId })
      .from(billingSubscription)
      .where(
        and(
          eq(billingSubscription.userId, topUp.userId),
          eq(billingSubscription.scope, "account"),
          eq(billingSubscription.status, "active")
        )
      )
      .limit(1);
    if (
      subscription === undefined ||
      subscription.customerId === null ||
      subscription.customerId === ""
    ) {
      await stopAutoTopUp(topUp);
      return;
    }
    const draft = await polar.orders.create(
      {
        amount: topUp.amountCents,
        customer_id: subscription.customerId,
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
    const [claimed] = await db
      .update(billingTopUp)
      .set({ orderId: draft.id, updatedAt: new Date() })
      .where(
        and(
          eq(billingTopUp.id, topUp.id),
          eq(billingTopUp.status, "pending"),
          sql`${billingTopUp.orderId} is null`
        )
      )
      .returning({ orderId: billingTopUp.orderId });
    if (claimed === undefined) {
      return;
    }
    orderId = draft.id;
  }
  try {
    const current = await polar.orders.get(orderId, { timeout: 10 });
    const order =
      current.status === "draft"
        ? await polar.orders.finalize(orderId, {}, { timeout: 30 })
        : current;
    await syncTopUpOrder(topUpOrderSchema.parse(order));
  } catch (error) {
    if (isPolarChargeRefused(error)) {
      await stopAutoTopUp(topUp);
      reportError(error, { operation: "billing:auto-top-up-refused" });
      const [payer] = await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, topUp.userId));
      if (payer !== undefined) {
        await notifyFailure(payer.email);
      }
      return;
    }
    throw error;
  }
};

/** Claims one automatic top-up when the balance is below the chosen amount. */
const claimAutoTopUp = async (userId: string, now: Date) => {
  const entitlement = await getAccountBillingEntitlement(userId);
  const { account } = entitlement;
  if (account === null) {
    return;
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
  if (team === undefined) {
    return;
  }
  await db.transaction(async (transaction) => {
    await lockPayer(transaction, userId);
    const settings = await getSettings(transaction, userId);
    const amountCents = settings?.autoTopUpAmountCents ?? 0;
    if (
      settings?.autoTopUpEnabled !== true ||
      amountCents <= 0 ||
      settings.topUpsBlockedAt !== null ||
      settings.deletionRequestedAt !== null
    ) {
      return;
    }
    // A team limit must not look like an empty account.
    const budget = await getBillingBudget(
      { ...account, organizationId: "" },
      transaction
    );
    if (
      budget.includedRemainingMicroCents + budget.topUpRemainingMicroCents >=
      (settings.autoTopUpThresholdCents ?? 0) * 1_000_000
    ) {
      return;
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
      return;
    }
    try {
      await assertCanBuy(transaction, { amountCents, now, userId });
    } catch (error) {
      if (error instanceof ORPCError) {
        return;
      }
      throw error;
    }
    await transaction
      .insert(billingTopUp)
      .values({
        amountCents,
        createdAt: now,
        id: crypto.randomUUID(),
        kind: "auto",
        status: "pending",
        updatedAt: now,
        userId,
      })
      .onConflictDoNothing();
  });
};

/** One account must not hold up the others. */
const attempt = async (run: () => Promise<void>) => {
  try {
    await run();
  } catch (error) {
    reportError(error, { operation: "billing:auto-top-up" });
  }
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
  const pending = await db
    .select()
    .from(billingTopUp)
    .where(
      and(
        eq(billingTopUp.kind, "auto"),
        eq(billingTopUp.status, "pending"),
        sql`(${billingTopUp.orderId} is null or ${lt(billingTopUp.updatedAt, new Date(now.getTime() - CHARGE_RETRY_MS))})`
      )
    )
    .orderBy(asc(billingTopUp.createdAt))
    .limit(20);
  for (const topUp of pending) {
    // oxlint-disable-next-line no-await-in-loop -- Charges run one at a time.
    await attempt(async () => {
      await chargeAutoTopUp(topUp, input.notifyFailure);
    });
  }
};

export const topUpAmountSchema = z
  .number()
  .int()
  .refine((value) => TOP_UP_AMOUNTS_CENTS.some((amount) => amount === value));

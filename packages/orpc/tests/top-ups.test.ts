import { reserveAiCreditUsage } from "@quieter/billing/ai-reservation";
import {
  getBillingBudget,
  getTopUpBalanceMicroCents,
} from "@quieter/billing/budget";
import {
  hasUsageBalance,
  recordBillingCreditUsage,
} from "@quieter/billing/credits";
import {
  checkTopUp,
  confirmTopUp,
  createTopUpCheckout,
  getTopUpOverview,
  runAutoTopUp,
  syncTopUpDispute,
  syncTopUpOrder,
  updateAutoTopUp,
} from "@quieter/billing/top-ups";
import {
  accountDeadline,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
  rateLimitBucket,
  user,
} from "@quieter/database/schema";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { getBillingTotalsMigration } from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

type Order = Parameters<typeof syncTopUpOrder>[0];

const fixture = vi.hoisted(() => ({
  beforeDraft: vi.fn<() => Promise<void>>(),
  charge: vi.fn<(order: Order) => Order>(),
  database: vi.fn<() => PostgresJsDatabase>(),
  disputes: new Map<string, string>(),
  listDisputes: vi.fn<() => Promise<void>>(),
  orders: new Map<string, Order>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The real driver is supplied after the disposable database starts.
vi.mock("@quieter/database/client", () => ({
  get db() {
    return fixture.database();
  },
}));
vi.mock(import("@quieter/env/server"), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      POLAR_AUTO_TOP_UP_ENABLED: true,
      POLAR_PRODUCT_CREDITS_ID: "credits",
      POLAR_PRODUCT_PRO_ID: "test-pro",
      QUIETER_DEPLOYMENT_ENV: "production" as const,
    },
  };
});
const createOrder = (metadata: Order["metadata"], amount: number): Order => {
  const order = {
    currency: "usd",
    customer: { external_id: "payer" },
    id: crypto.randomUUID(),
    metadata,
    net_amount: amount,
    refunded_amount: 0,
    status: "draft",
    total_amount: amount,
  };
  fixture.orders.set(order.id, order);
  return order;
};
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stands in for the payment provider.
vi.mock("../../billing/src/polar.ts", () => ({
  getPolarClient: async () => {
    await Promise.resolve();
    return {
      checkouts: {
        create: async (input: {
          metadata: Order["metadata"];
          prices: Record<string, { price_amount: number }[]>;
        }) => {
          await Promise.resolve();
          const order = createOrder(
            input.metadata,
            input.prices.credits?.[0]?.price_amount ?? 0
          );
          return { id: order.id, url: "https://checkout.example" };
        },
      },
      disputes: {
        async *iterList() {
          await Promise.resolve();
          for (const [order_id, status] of fixture.disputes) {
            yield { order_id, status };
          }
        },
        list: async (input: { order_id: string[] }) => {
          await fixture.listDisputes();
          const status = fixture.disputes.get(input.order_id[0] ?? "");
          return { items: status === undefined ? [] : [{ status }] };
        },
      },
      orders: {
        create: async (input: {
          amount: number;
          metadata: Order["metadata"];
        }) => {
          await fixture.beforeDraft();
          return createOrder(input.metadata, input.amount);
        },
        finalize: async (id: string) => {
          await Promise.resolve();
          const order = fixture.orders.get(id);
          if (order?.status !== "draft") {
            throw new Error("Not a draft.");
          }
          const charged = fixture.charge(order);
          fixture.orders.set(id, charged);
          return charged;
        },
        get: async (id: string) => {
          await Promise.resolve();
          return fixture.orders.get(id);
        },
        async *iterList() {
          await Promise.resolve();
          for (const order of fixture.orders.values()) {
            if (order.status !== "draft") {
              yield order;
            }
          }
        },
        list: async (input: { checkout_id: string }) => {
          await Promise.resolve();
          const order = fixture.orders.get(input.checkout_id);
          return { items: order?.status === "paid" ? [order] : [] };
        },
      },
    };
  },
  isPolarChargeRefused: (error: unknown) =>
    error instanceof Error && error.message === "declined",
}));

const tables = [
  accountDeadline,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
  rateLimitBucket,
  user,
];
const DAY_MS = 86_400_000;
const DOLLAR = 100_000_000;
let database: Awaited<ReturnType<typeof createTestPostgres>>;

const startPeriod = async (periodStart: Date, createdAt = periodStart) => {
  await database.client`TRUNCATE "billingSubscription"`;
  await database.client`
    INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "plan", "provider", "createdAt", "currentPeriodStart", "currentPeriodEnd", "periodCreditAmountCents", "providerCustomerId", "providerProductId", "providerSubscriptionId", "metadata", "updatedAt")
    VALUES ('payer', 'payer', 'account', 'active', 'pro', 'polar', ${createdAt.toISOString()}, ${periodStart.toISOString()}, ${new Date(periodStart.getTime() + 30 * DAY_MS).toISOString()}, 2000, 'customer', 'test-pro', 'subscription', ${JSON.stringify({ quieterProduct: "pro", quieterScope: "account", quieterUserId: "payer" })}::text::jsonb, now())`;
  return {
    billingOwnerUserId: "payer",
    creditAmountCents: 2000,
    currentPeriodEnd: new Date(periodStart.getTime() + 30 * DAY_MS),
    currentPeriodStart: periodStart,
    externalCustomerId: "payer",
    organizationId: "team",
    product: "pro" as const,
    providerSubscriptionId: "subscription",
    scope: "account" as const,
  };
};
const openCheckout = async (amountCents: number) => {
  await createTopUpCheckout({
    amountCents,
    customerEmail: "payer@example.com",
    returnUrl: "https://app.example/settings",
    userId: "payer",
  });
  const order = [...fixture.orders.values()].at(-1);
  if (order === undefined) {
    throw new Error("No checkout was created.");
  }
  return order;
};
const pay = async (order: Order) => {
  const paid = { ...order, status: "paid" };
  fixture.orders.set(order.id, paid);
  await syncTopUpOrder(paid);
  return paid;
};
const dispute = async (order: Order, status: string) => {
  fixture.disputes.set(order.id, status);
  await syncTopUpDispute({ order_id: order.id, status });
};
type Account = Awaited<ReturnType<typeof startPeriod>>;
const spend = async (
  account: Account,
  dollars: number,
  aiReservationId?: string
) =>
  await recordBillingCreditUsage({
    account,
    aiReservationId,
    category: aiReservationId === undefined ? "mail" : "ai",
    costMicroCents: dollars * DOLLAR,
    dedupeKey: crypto.randomUUID(),
  });
const reserve = async (
  account: Account,
  includedOnly = false,
  admittedAt = new Date()
) => {
  const id = await reserveAiCreditUsage({
    account,
    admittedAt,
    groupId: "group",
    includedOnly,
    kind: "team",
    organizationId: "team",
    usageKind: "aiChat",
  });
  if (id === null) {
    throw new Error("Nothing was reserved.");
  }
  return id;
};
const balance = async () =>
  (await getTopUpBalanceMicroCents("payer", database.database)) / DOLLAR;
const enableAuto = async (monthlyLimitCents = 10_000) => {
  await updateAutoTopUp({
    amountCents: 1000,
    enabled: true,
    monthlyLimitCents,
    thresholdCents: 1000,
    userId: "payer",
  });
};
/** Leaves $9 of the $20 plan balance and a $10 purchase, below the trigger. */
const spendBelowTrigger = async () => {
  const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
  await spend(account, 21);
  return account;
};
/** Looks up every purchase, as the due dates do over time. */
const checkAll = async () => {
  const topUps = await database.client<{ id: string }[]>`
    SELECT "id" FROM "billingTopUp"`;
  for (const { id } of topUps) {
    // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
    await checkTopUp(id, new Date());
  }
};
/** A failed run is reported and repeated later. */
const runAuto = async (now = new Date()) => {
  await runAutoTopUp("payer", now).catch(() => null);
};
const isDue = async (kind: string) => {
  const rows = await database.client`
    SELECT 1 FROM "accountDeadline" WHERE "kind" = ${kind} AND "dueAt" <= now()`;
  return rows.length > 0;
};
const isAutoEnabled = async () => {
  const { auto } = await getTopUpOverview("payer");
  return auto.enabled;
};
const limitAfter = async (daysIntoSecondPeriod: number) => {
  const periodStart = new Date(Date.now() - daysIntoSecondPeriod * DAY_MS);
  await startPeriod(periodStart, new Date(periodStart.getTime() - 30 * DAY_MS));
  const { monthlyLimitCents } = await getTopUpOverview("payer");
  return monthlyLimitCents;
};

describe.skipIf(!canRunTestPostgres())("top-up credits", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      ALTER TABLE "billingTopUp" ALTER COLUMN "reversedCents" SET DEFAULT 0;
      CREATE UNIQUE INDEX ON "billingTopUp" ("userId") WHERE "kind" = 'auto' and "status" = 'pending';
      CREATE UNIQUE INDEX ON "billingCreditUsageEvent" ("dedupeKey");
      ${getBillingTotalsMigration()}`
    );
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    fixture.disputes.clear();
    fixture.orders.clear();
    fixture.listDisputes.mockReset().mockResolvedValue();
    fixture.beforeDraft.mockReset().mockResolvedValue();
    fixture.charge
      .mockReset()
      .mockImplementation((order) => ({ ...order, status: "paid" }));
    fixture.database.mockReturnValue(database.database);
    await database.client.unsafe(
      [
        ...tables.map(
          (table) =>
            /"(?<name>\w+)"/u.exec(createTableStatements([table]))?.groups?.name
        ),
        "billingCreditBalance",
        "billingPeriodUsage",
      ]
        .map((name) => `TRUNCATE "${name}";`)
        .join("")
    );
    await database.client`
      INSERT INTO "user" ("id", "email") VALUES ('payer', 'payer@example.com')`;
    await database.client`
      INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES ('team', 'team', 'payer')`;
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('member', 'team', 'payer', 'owner')`;
    await startPeriod(new Date(Date.now() - 10 * DAY_MS));
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("the plan balance pays first and unused credits roll over", async () => {
    await pay(await openCheckout(2500));
    const first = await startPeriod(new Date(Date.now() - 29 * DAY_MS));
    await spend(first, 15);
    await expect(balance()).resolves.toBe(25);
    await spend(first, 15);
    await expect(balance()).resolves.toBe(15);

    const second = await startPeriod(new Date(Date.now() - DAY_MS));
    await spend(second, 20);
    await expect(balance()).resolves.toBe(15);
    // We bear what neither balance covers.
    const last = await spend(second, 40);
    expect(last.chargeableCostMicroCents).toBe(15 * DOLLAR);
    await expect(balance()).resolves.toBe(0);
  });

  test("a repeated or late event never adds credits twice", async () => {
    const order = await openCheckout(1000);
    const topUpId = String(order.metadata.quieterTopUpId);
    await expect(balance()).resolves.toBe(0);
    fixture.orders.set(order.id, { ...order, status: "paid" });
    await expect(
      confirmTopUp({ id: topUpId, userId: "payer" })
    ).resolves.toStrictEqual({ amountCents: 1000, status: "paid" });
    const paid = await pay(order);
    await expect(balance()).resolves.toBe(10);

    await syncTopUpOrder({
      ...paid,
      refunded_amount: 400,
      status: "partially_refunded",
    });
    await syncTopUpOrder(paid);
    await expect(balance()).resolves.toBe(6);
  });

  test("another person cannot confirm the purchase", async () => {
    const order = await openCheckout(1000);
    await expect(
      confirmTopUp({
        id: String(order.metadata.quieterTopUpId),
        userId: "stranger",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("an order for less than the purchase adds nothing", async () => {
    const order = await openCheckout(10_000);
    await pay({ ...order, net_amount: 100, total_amount: 100 });
    await expect(balance()).resolves.toBe(0);
  });

  test("a dispute takes credits back and stops further purchases", async () => {
    await pay(await openCheckout(1000));
    const order = await openCheckout(1000);
    await pay(order);
    await enableAuto();
    await dispute(order, "needs_response");
    await expect(balance()).resolves.toBe(10);
    await expect(isAutoEnabled()).resolves.toBeFalsy();
    await expect(openCheckout(1000)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await dispute(order, "won");
    await expect(balance()).resolves.toBe(20);
    // A late copy of the first event must not take them back again.
    await syncTopUpDispute({ order_id: order.id, status: "needs_response" });
    await expect(balance()).resolves.toBe(20);
  });

  test("a dispute is read again when its purchase changes meanwhile", async () => {
    const order = await openCheckout(1000);
    const paid = await pay(order);
    fixture.disputes.set(order.id, "needs_response");
    let reads = 0;
    fixture.listDisputes.mockImplementation(async () => {
      reads += 1;
      if (reads === 2) {
        // The dispute is won and a refund arrives while the first answer is on its way.
        fixture.disputes.set(order.id, "won");
        await syncTopUpOrder({
          ...paid,
          refunded_amount: 400,
          status: "partially_refunded",
        });
      }
    });
    await syncTopUpDispute({ order_id: order.id, status: "needs_response" });
    expect(reads).toBe(3);
    await expect(balance()).resolves.toBe(6);
  });

  test("a dispute that arrives before its payment still counts", async () => {
    const order = await openCheckout(1000);
    const paid = { ...order, status: "paid" };
    fixture.orders.set(order.id, paid);
    await dispute(paid, "needs_response");
    await syncTopUpOrder(paid);
    await expect(balance()).resolves.toBe(0);
  });

  test("a dispute without an event is found once and can be released", async () => {
    const order = await openCheckout(1000);
    await pay(order);
    fixture.disputes.set(order.id, "lost");
    await checkAll();
    await expect(balance()).resolves.toBe(0);
    await expect(openCheckout(1000)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await database.client`
      UPDATE "billingAccountSettings" SET "topUpsBlockedAt" = NULL`;
    await checkAll();
    // The provider can also send the same event again.
    await syncTopUpDispute({ order_id: order.id, status: "lost" });
    await expect(getTopUpOverview("payer")).resolves.toMatchObject({
      isBlocked: false,
    });
  });

  test("a payment and a refund without an event are found", async () => {
    const order = await openCheckout(1000);
    await checkAll();
    await expect(balance()).resolves.toBe(0);
    fixture.orders.set(order.id, { ...order, status: "paid" });
    await checkAll();
    await checkAll();
    await expect(balance()).resolves.toBe(10);
    fixture.orders.set(order.id, {
      ...order,
      refunded_amount: 400,
      status: "partially_refunded",
    });
    await checkAll();
    await expect(balance()).resolves.toBe(6);
  });

  test("a request that may only use the plan balance never holds added credits", async () => {
    await pay(await openCheckout(1000));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await spend(account, 15);
    await reserve(account, true);
    await expect(
      getBillingBudget(account, database.database)
    ).resolves.toMatchObject({ topUpRemainingMicroCents: 10 * DOLLAR });
  });

  test("a claimed charge ends when the plan ended before its draft", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    fixture.beforeDraft.mockRejectedValueOnce(new Error("timed out"));
    await runAuto();
    await database.client`TRUNCATE "billingSubscription"`;
    await runAuto(new Date(Date.now() + 10 * 60_000));
    const rows = await database.client`
      SELECT "status" FROM "billingTopUp" WHERE "kind" = 'auto'`;
    expect(rows).toMatchObject([{ status: "failed" }]);
    expect(fixture.charge).not.toHaveBeenCalled();
  });

  test("a dispute stops automatic charges even when the second check fails", async () => {
    const order = await openCheckout(1000);
    await pay(order);
    await enableAuto();
    fixture.disputes.set(order.id, "needs_response");
    fixture.listDisputes.mockResolvedValueOnce();
    fixture.listDisputes.mockRejectedValueOnce(new Error("timed out"));
    await expect(
      syncTopUpDispute({ order_id: order.id, status: "needs_response" })
    ).rejects.toThrow("timed out");
    await expect(balance()).resolves.toBe(0);
    await runAuto();
    expect(fixture.charge).not.toHaveBeenCalled();
  });

  test("a dispute won after the account is gone waits for a refund", async () => {
    const order = await openCheckout(1000);
    await pay(order);
    await dispute(order, "needs_response");
    await database.client`DELETE FROM "user"`;
    await dispute(order, "won");
    await expect(balance()).resolves.toBe(0);
    const [topUp] = await database.client`SELECT "status" FROM "billingTopUp"`;
    expect(topUp).toMatchObject({ status: "held" });
  });

  test("a send from a team without added credits never spends them", async () => {
    await pay(await openCheckout(1000));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await spend(account, 20);
    await recordBillingCreditUsage({
      account: {
        ...account,
        authorizedCostMicroCents: DOLLAR,
        includedOnly: true,
      },
      category: "mail",
      costMicroCents: DOLLAR,
      dedupeKey: "send",
    });
    await expect(balance()).resolves.toBe(10);
  });

  test("AI keeps working on added credits alone, unless the team may not", async () => {
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await spend(account, 20);
    await expect(hasUsageBalance(account)).resolves.toBeFalsy();
    await pay(await openCheckout(1000));
    await expect(hasUsageBalance(account)).resolves.toBeTruthy();
    await database.client`
      INSERT INTO "organizationMailUsageSettings" ("organizationId", "overageEnabled") VALUES ('team', false)`;
    await expect(hasUsageBalance(account)).resolves.toBeFalsy();
  });

  test("a team without added credits never spends them on its last request", async () => {
    await pay(await openCheckout(2500));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await database.client`
      INSERT INTO "organizationMailUsageSettings" ("organizationId", "overageEnabled") VALUES ('team', false)`;
    await spend(account, 30, await reserve(account));
    await expect(balance()).resolves.toBe(25);
  });

  test("a request without an answer does not hold credits for long", async () => {
    await pay(await openCheckout(1000));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    const threeHoursAgo = new Date(Date.now() - 3 * 3_600_000);
    await reserve(account, false, threeHoursAgo);
    await expect(
      getBillingBudget(account, database.database)
    ).resolves.toMatchObject({ authorizedCostMicroCents: 30 * DOLLAR });
  });

  test("a running request pays what it held after the team limit drops", async () => {
    await pay(await openCheckout(2500));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await spend(account, 20);
    const reservation = await reserve(account);
    await database.client`
      INSERT INTO "organizationMailUsageSettings" ("organizationId", "overageEnabled") VALUES ('team', false)`;
    await spend(account, 10, reservation);
    await expect(balance()).resolves.toBe(15);
  });

  test("search preparation never spends added credits", async () => {
    await pay(await openCheckout(2500));
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    await spend(account, 30, await reserve(account, true));
    await expect(balance()).resolves.toBe(25);
  });

  test("a request that runs across a renewal keeps its credits", async () => {
    await pay(await openCheckout(2500));
    const first = await startPeriod(new Date(Date.now() - 29 * DAY_MS));
    await spend(first, 20);
    const beforeRenewal = new Date(Date.now() - 3_600_000);
    const reservation = await reserve(first, false, beforeRenewal);
    const second = await startPeriod(new Date(Date.now() - 1_800_000));
    const admitted = await getBillingBudget(second, database.database);
    // The plan balance of $20 and the $15 that the request does not hold.
    expect(admitted.authorizedCostMicroCents).toBe(35 * DOLLAR);
    await spend(first, 25, reservation);
    await expect(balance()).resolves.toBe(0);
  });

  test("the monthly limit counts when a checkout was paid", async () => {
    const early = await openCheckout(10_000);
    await database.client`
      UPDATE "billingTopUp" SET "createdAt" = now() - interval '40 days'`;
    await pay(early);
    await expect(openCheckout(1000)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  test("checkouts opened together cannot pass the monthly limit", async () => {
    const first = await openCheckout(10_000);
    const second = await openCheckout(10_000);
    await pay(first);
    await pay(second);
    await expect(balance()).resolves.toBe(100);
    await expect(getTopUpOverview("payer")).resolves.toMatchObject({
      isBlocked: true,
      remainingThisMonthCents: 0,
    });
  });

  test("the monthly limit rises only after a renewal had time to fail", async () => {
    const unsettled = await limitAfter(1);
    await expect(limitAfter(6)).resolves.toBeGreaterThan(unsettled);
  });

  test("automatic top-ups need a purchase first and run one at a time", async () => {
    await expect(enableAuto()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    await Promise.all([runAuto(), runAuto()]);
    expect(fixture.charge).toHaveBeenCalledOnce();
    await expect(balance()).resolves.toBe(19);
  });

  test("one automatic top-up must reach the amount that starts it", async () => {
    await pay(await openCheckout(1000));
    await expect(
      updateAutoTopUp({
        amountCents: 1000,
        enabled: true,
        monthlyLimitCents: 5000,
        thresholdCents: 1100,
        userId: "payer",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(isAutoEnabled()).resolves.toBeFalsy();
  });

  test("only usage of the customer starts an automatic top-up", async () => {
    await pay(await openCheckout(1000));
    await updateAutoTopUp({
      amountCents: 1000,
      enabled: true,
      monthlyLimitCents: 5000,
      thresholdCents: 1000,
      userId: "payer",
    });
    await runAuto();
    expect(fixture.charge).not.toHaveBeenCalled();
    await database.client`TRUNCATE "accountDeadline"`;
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));

    await spend(account, 15);
    await expect(isDue("autoTopUp")).resolves.toBeFalsy();
    await database.client`
      UPDATE "billingAccountSettings" SET "incomingMailLimitCents" = 10000`;
    await recordBillingCreditUsage({
      account,
      category: "mail",
      costMicroCents: 28 * DOLLAR,
      dedupeKey: "strangers",
      metadata: { direction: "inbound" },
    });
    await expect(isDue("autoTopUp")).resolves.toBeFalsy();

    await spend(account, 1);
    await expect(isDue("autoTopUp")).resolves.toBeTruthy();
    await runAuto();
    await runAuto(new Date(Date.now() + 10 * 60_000));
    expect(fixture.charge).toHaveBeenCalledOnce();
  });

  test("a limit holds a top-up back until the next day", async () => {
    await pay(await openCheckout(1000));
    await enableAuto(1000);
    const account = await spendBelowTrigger();
    const now = new Date();
    await expect(runAutoTopUp("payer", now)).resolves.toBeNull();
    await spend(account, 10);
    await expect(runAutoTopUp("payer", now)).resolves.toStrictEqual(
      new Date(now.getTime() + DAY_MS)
    );
    expect(fixture.charge).toHaveBeenCalledOnce();
  });

  test("each purchase is looked up less and less often, then never again", async () => {
    const order = await openCheckout(1000);
    const id = String(order.metadata.quieterTopUpId);
    const opened = Date.now();
    await expect(checkTopUp(id, new Date())).resolves.not.toBeNull();
    await expect(
      checkTopUp(id, new Date(opened + 2 * DAY_MS))
    ).resolves.toBeNull();
    await pay(order);
    const next = await checkTopUp(id, new Date(opened + 2 * DAY_MS));
    expect(next?.getTime()).toBeGreaterThan(opened + 6 * DAY_MS);
    await expect(
      checkTopUp(id, new Date(opened + 121 * DAY_MS))
    ).resolves.toBeNull();
  });

  test("automatic top-ups also work during a trial", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    await database.client`UPDATE "billingSubscription" SET "status" = 'trialing'`;
    await runAuto();
    expect(fixture.charge).toHaveBeenCalledOnce();
    await expect(balance()).resolves.toBe(19);
  });

  test("a running request does not trigger an automatic top-up", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    const account = await startPeriod(new Date(Date.now() - 10 * DAY_MS));
    // $11 is left, and the request holds more than the last dollar.
    await spend(account, 19);
    await reserve(account);
    await runAuto();
    expect(fixture.charge).not.toHaveBeenCalled();
  });

  test("credits refunded after use stop automatic top-ups", async () => {
    const paid = await pay(await openCheckout(1000));
    await enableAuto();
    await spend(await startPeriod(new Date(Date.now() - 10 * DAY_MS)), 30);
    await syncTopUpOrder({ ...paid, refunded_amount: 1000 });
    await expect(getTopUpOverview("payer")).resolves.toMatchObject({
      balanceCents: 0,
      owedCents: 1000,
    });
    await runAuto();
    expect(fixture.charge).not.toHaveBeenCalled();
  });

  test("changed settings cancel a charge that is still waiting", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    fixture.charge.mockImplementation(() => {
      throw new Error("The connection closed.");
    });
    await runAuto();
    await updateAutoTopUp({
      amountCents: 5000,
      enabled: true,
      monthlyLimitCents: 5000,
      thresholdCents: 5000,
      userId: "payer",
    });
    fixture.charge.mockClear();
    await runAuto(new Date(Date.now() + 10 * 60_000));
    expect(fixture.charge).not.toHaveBeenCalled();
    await expect(balance()).resolves.toBe(9);
  });

  test("turning it off while the charge is prepared prevents the charge", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    fixture.beforeDraft.mockImplementation(async () => {
      await updateAutoTopUp({
        amountCents: 1000,
        enabled: false,
        monthlyLimitCents: 1000,
        thresholdCents: 1000,
        userId: "payer",
      });
    });
    await runAuto();
    expect(fixture.beforeDraft).toHaveBeenCalledOnce();
    expect(fixture.charge).not.toHaveBeenCalled();
  });

  test("automatic top-ups stop at the daily and monthly maximum", async () => {
    await pay(await openCheckout(1000));
    await enableAuto(4000);
    await spend(await startPeriod(new Date(Date.now() - 10 * DAY_MS)), 20);
    await database.client`
      INSERT INTO "organizationMailUsageSettings" ("organizationId", "overageEnabled") VALUES ('team', false)`;
    const now = Date.now();
    const exhaust = async () => {
      const left = (await balance()) * DOLLAR;
      await database.client`
        INSERT INTO "billingCreditUsageEvent" ("id", "dedupeKey", "userId", "topUpCostMicroCents", "billableCostMicroCents", "costMicroCents", "chargeableCostMicroCents")
        VALUES (${crypto.randomUUID()}, ${crypto.randomUUID()}, 'payer', ${left}, 0, ${left}, ${left})`;
    };
    for (let pass = 0; pass < 6; pass += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Each pass follows the last one.
      await exhaust();
      // oxlint-disable-next-line no-await-in-loop -- Each pass follows the last one.
      await runAuto(new Date(now + pass * 1000));
    }
    expect(fixture.charge).toHaveBeenCalledTimes(3);
    for (let pass = 2; pass < 6; pass += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Each pass follows the last one.
      await exhaust();
      // oxlint-disable-next-line no-await-in-loop -- Each pass follows the last one.
      await runAuto(new Date(now + pass * DAY_MS));
    }
    expect(fixture.charge).toHaveBeenCalledTimes(4);
  });

  test("a declined card turns automatic top-ups off once", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    fixture.charge.mockImplementation(() => {
      throw new Error("declined");
    });
    await runAuto();
    await runAuto();
    expect(fixture.charge).toHaveBeenCalledOnce();
    await expect(isDue("autoTopUpNotice")).resolves.toBeTruthy();
    await expect(isAutoEnabled()).resolves.toBeFalsy();
    await expect(balance()).resolves.toBe(9);
  });

  test("a charge with a lost answer is credited without a second charge", async () => {
    await pay(await openCheckout(1000));
    await enableAuto();
    await spendBelowTrigger();
    fixture.charge.mockImplementation((order) => {
      fixture.orders.set(order.id, { ...order, status: "paid" });
      throw new Error("The connection closed.");
    });
    await runAuto();
    await expect(balance()).resolves.toBe(9);
    await runAuto(new Date(Date.now() + 10 * 60_000));
    expect(fixture.charge).toHaveBeenCalledOnce();
    await expect(balance()).resolves.toBe(19);
  });
});

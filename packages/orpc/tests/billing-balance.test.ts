import {
  releaseAiCreditUsage,
  reserveAiCreditUsage,
  settleAiCreditUsage,
} from "@quieter/billing/ai-reservation";
import { getBillingBudget } from "@quieter/billing/budget";
import {
  getBillingCreditUsage,
  recordBillingCreditUsage,
} from "@quieter/billing/credits";
import {
  getIncomingMailBudget,
  updateIncomingMailLimit,
} from "@quieter/billing/incoming-mail";
import { updateOrganizationMailUsageSettings } from "@quieter/billing/organization-mail-usage";
import {
  accountDeadline,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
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

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The real driver is supplied after the disposable database starts.
vi.mock("@quieter/database/client", () => ({
  get db() {
    return fixture.database();
  },
  retryIdempotentDatabaseQuery: async <Result>(run: () => Promise<Result>) =>
    await run(),
}));

const tables = [
  accountDeadline,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
  user,
];
const DAY_MS = 86_400_000;
const DOLLAR = 100_000_000;
const PLAN_DOLLARS = 20;
const periodStart = new Date(Date.now() - 10 * DAY_MS);
const periodEnd = new Date(periodStart.getTime() + 30 * DAY_MS);
let database: Awaited<ReturnType<typeof createTestPostgres>>;

const accountOf = (organizationId: string) => ({
  billingOwnerUserId: "payer",
  creditAmountCents: PLAN_DOLLARS * 100,
  currentPeriodEnd: periodEnd,
  currentPeriodStart: periodStart,
  externalCustomerId: "payer",
  organizationId,
  product: "pro" as const,
  providerSubscriptionId: "subscription",
  scope: "account" as const,
});
const billingOf = (organizationId: string) => ({
  account: accountOf(organizationId),
  admittedAt: new Date(),
  groupId: "group",
  kind: "team" as const,
  organizationId,
  usageKind: "aiChat" as const,
});
/** Provider dollars. The customer pays 1.5 times as much. */
const reserve = async (organizationId: string, maximumCostUsd: number) =>
  await reserveAiCreditUsage(billingOf(organizationId), maximumCostUsd);
const settle = async (
  organizationId: string,
  reservationId: string | null,
  costUsd: number
) => {
  await settleAiCreditUsage({
    billing: billingOf(organizationId),
    costUsd,
    reservationId,
  });
};
const buy = async (dollars: number) => {
  await database.client`
    INSERT INTO "billingTopUp" ("id", "userId", "kind", "status", "amountCents", "reversedCents", "createdAt")
    VALUES (${crypto.randomUUID()}, 'payer', 'manual', 'paid', ${dollars * 100}, 0, now())`;
};
/** Pro includes $20 of incoming mail at customer prices. */
const receive = async (organizationId: string, dollars: number) => {
  await recordBillingCreditUsage({
    account: accountOf(organizationId),
    category: "mail",
    costMicroCents: dollars * DOLLAR,
    dedupeKey: crypto.randomUUID(),
    metadata: { direction: "inbound" },
  });
};
const limitTeam = async (organizationId: string, dollars: number) => {
  await database.client`
    INSERT INTO "organizationMailUsageSettings" ("organizationId", "overageEnabled", "monthlyOverageLimitMicroCents")
    VALUES (${organizationId}, true, ${dollars * DOLLAR})`;
};
const changeTeamLimit = async (
  actorUserId: string,
  spending: { dollars?: number | null; enabled?: boolean }
) => {
  const [current] = await database.client<{ at: Date }[]>`
    SELECT "updatedAt" AS at FROM "organizationMailUsageSettings" WHERE "organizationId" = 'one'`;
  await updateOrganizationMailUsageSettings({
    actorUserId,
    organizationId: "one",
    spending: {
      expectedRevision:
        current === undefined ? null : new Date(current.at).toISOString(),
      monthlyOverageLimitMicroCents:
        typeof spending.dollars === "number"
          ? spending.dollars * DOLLAR
          : spending.dollars,
      overageEnabled: spending.enabled,
    },
  });
};
type Totals = { charged: number; cost: number; topUp: number };
/** What the ledger itself says, which the totals must always match. */
const readLedger = async () => {
  const [ledger] = await database.client<Totals[]>`
    SELECT
      coalesce(sum("costMicroCents"), 0)::float8 AS cost,
      coalesce(sum("chargeableCostMicroCents"), 0)::float8 AS charged,
      coalesce(sum("topUpCostMicroCents"), 0)::float8 AS "topUp"
    FROM "billingCreditUsageEvent"`;
  return { ...ledger };
};
const readTotals = async () => {
  const [totals] = await database.client<Totals[]>`
    SELECT
      coalesce(sum("costMicroCents"), 0)::float8 AS cost,
      coalesce(sum("chargeableCostMicroCents"), 0)::float8 AS charged,
      coalesce(sum("beyondPlanMicroCents"), 0)::float8 AS "topUp"
    FROM "billingPeriodUsage" WHERE "userId" = 'payer'`;
  return { ...totals };
};
const readCredits = async () => {
  const [row] = await database.client<{ balance: number }[]>`
    SELECT "microCents"::float8 AS balance FROM "billingCreditBalance" WHERE "userId" = 'payer'`;
  return (row?.balance ?? 0) / DOLLAR;
};

describe.skipIf(!canRunTestPostgres())("the balance of a payer", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "billingCreditUsageEvent" ("dedupeKey");
      INSERT INTO "billingTopUp" ("id", "userId", "status", "amountCents", "reversedCents")
        VALUES ('a', 'old', 'paid', 2500, 500), ('b', 'old', 'pending', 1000, 0);
      INSERT INTO "billingCreditUsageEvent" ("id", "dedupeKey", "scope", "userId", "providerSubscriptionId", "billingPeriodStart", "sourceOrganizationId", "category", "metadata", "billableCostMicroCents", "chargeableCostMicroCents", "costMicroCents", "topUpCostMicroCents")
        SELECT 'e' || n, 'e' || n, 'account', 'old', 'sub', '2026-01-01', 'team', 'ai', '{"usageKind":"aiChat"}', 0, 300000000, 300000000, 100000000 FROM generate_series(1, 3) n;
      ${getBillingTotalsMigration()}`
    );
  }, 60_000);

  beforeEach(async () => {
    fixture.database.mockReturnValue(database.database);
    await database.client.unsafe(
      tables
        .map((table) => createTableStatements([table]))
        .map((statement) => /"(?<name>\w+)"/u.exec(statement)?.groups?.name)
        .map((name) => `TRUNCATE "${name}";`)
        .join("")
    );
    await database.client`DELETE FROM "billingCreditBalance" WHERE "userId" <> 'old'`;
    await database.client`DELETE FROM "billingPeriodUsage" WHERE "userId" <> 'old'`;
    await database.client`INSERT INTO "user" ("id") VALUES ('payer')`;
    await database.client`
      INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES ('one', 'One', 'payer'), ('two', 'Two', 'payer')`;
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('1', 'one', 'payer', 'owner'), ('2', 'two', 'payer', 'owner')`;
    await database.client`
      INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "currentPeriodStart", "currentPeriodEnd", "periodCreditAmountCents", "providerSubscriptionId")
      VALUES ('payer', 'payer', 'account', 'active', ${periodStart.toISOString()}, ${periodEnd.toISOString()}, ${PLAN_DOLLARS * 100}, 'subscription')`;
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("usage from before the totals existed is counted once", async () => {
    const rows = await database.client`
      SELECT "microCents"::float8 AS balance FROM "billingCreditBalance" WHERE "userId" = 'old'`;
    const usage = await database.client`
      SELECT "beyondPlanMicroCents"::float8 AS beyond, "costMicroCents"::float8 AS cost FROM "billingPeriodUsage" WHERE "userId" = 'old'`;
    expect(rows).toMatchObject([{ balance: 17 * DOLLAR }]);
    expect(usage).toMatchObject([{ beyond: 3 * DOLLAR, cost: 9 * DOLLAR }]);
  });

  test("requests at the same time never charge more than the balance", async () => {
    await buy(10);
    const attempts = await Promise.allSettled(
      Array.from({ length: 30 }, async (_, index) => {
        const team = index % 2 === 0 ? "one" : "two";
        const reservation = await reserve(team, 2);
        await settle(team, reservation, 2);
      })
    );
    // $30 pays for ten requests of $3.
    expect(
      attempts.filter(({ status }) => status === "fulfilled").length
    ).toBeLessThanOrEqual(10);
    const ledger = await readLedger();
    expect(ledger.charged).toBeLessThanOrEqual(30 * DOLLAR);
    expect(ledger.charged).toBe(ledger.cost);
    await expect(readTotals()).resolves.toStrictEqual(ledger);
    await expect(readCredits()).resolves.toBeGreaterThanOrEqual(0);
  });

  test("two requests on one bill run side by side", async () => {
    const first = await reserve("one", 2);
    const second = await reserve("two", 2);
    expect(first).not.toBe(second);
    await expect(
      getBillingBudget(accountOf("one"), database.database)
    ).resolves.toMatchObject({
      authorizedCostMicroCents: (PLAN_DOLLARS - 6) * DOLLAR,
    });
  });

  test("a request waits while others hold what it needs, then the last one may start", async () => {
    const running = await reserve("one", 13);
    await expect(reserve("two", 1)).rejects.toThrow(/current request/iu);
    await settle("one", running, 12);
    // $2 are left. The request costs $3, and we bear the rest.
    await settle("two", await reserve("two", 2), 2);
    await expect(readLedger()).resolves.toMatchObject({
      charged: PLAN_DOLLARS * DOLLAR,
      cost: 21 * DOLLAR,
    });
    await expect(reserve("one", 0.01)).rejects.toThrow(
      /available usage balance/iu
    );
  });

  test("a team limit holds even when a request costs more than expected", async () => {
    await buy(25);
    await limitTeam("one", 5);
    await settle("two", await reserve("two", 10), 40 / 3);
    const reservation = await reserve("one", 2);
    await settle("one", reservation, 10);
    const { organizations } = await getBillingCreditUsage(
      accountOf("one"),
      database.database
    );
    expect(
      organizations.find(({ organizationId }) => organizationId === "one")
    ).toMatchObject({ beyondPlanMicroCents: 5 * DOLLAR });
    await expect(readCredits()).resolves.toBe(20);
  });

  test("a costly request leaves what other requests hold", async () => {
    const small = await reserve("one", 2);
    const large = await reserve("two", 2);
    await settle("two", large, 20);
    await settle("one", small, 2);
    const usage = await getBillingCreditUsage(
      accountOf("one"),
      database.database
    );
    expect(usage.organizations).toHaveLength(2);
    expect(usage.chargeableCostMicroCents).toBe(PLAN_DOLLARS * DOLLAR);
    await expect(
      database.client`SELECT "chargeableCostMicroCents"::float8 AS charged FROM "billingCreditUsageEvent" WHERE "organizationId" = 'one'`
    ).resolves.toMatchObject([{ charged: 3 * DOLLAR }]);
  });

  test("a released or repeated request costs nothing more", async () => {
    await releaseAiCreditUsage(await reserve("one", 5));
    const reservation = await reserve("one", 2);
    await settle("one", reservation, 2);
    await settle("one", reservation, 2);
    await expect(readTotals()).resolves.toMatchObject({ cost: 3 * DOLLAR });
  });

  test("incoming mail uses its own allowance and never the credits", async () => {
    await buy(10);
    await receive("one", 15);
    await receive("two", 40);
    await expect(readLedger()).resolves.toMatchObject({
      charged: 0,
      cost: 55 * DOLLAR,
    });
    await expect(readCredits()).resolves.toBe(10);
    await expect(
      getBillingBudget(accountOf("one"), database.database)
    ).resolves.toMatchObject({
      authorizedCostMicroCents: (PLAN_DOLLARS + 10) * DOLLAR,
    });
  });

  test("incoming mail uses credits only up to the payer's limit", async () => {
    await buy(10);
    await updateIncomingMailLimit({ limitCents: 2500, userId: "payer" });
    await receive("one", 18);
    await receive("two", 5);
    // $20 are included, so $3 come from the plan balance.
    await expect(readLedger()).resolves.toMatchObject({ charged: 3 * DOLLAR });
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        await receive("one", 5);
      })
    );
    await expect(readLedger()).resolves.toMatchObject({ charged: 25 * DOLLAR });
    await expect(readCredits()).resolves.toBe(5);
    await expect(
      getIncomingMailBudget(accountOf("one"), database.database)
    ).resolves.toMatchObject({
      allowanceRemainingMicroCents: 0,
      limitRemainingMicroCents: 0,
    });
  });

  test("a higher limit does not charge for mail that already arrived", async () => {
    await receive("one", 50);
    await updateIncomingMailLimit({ limitCents: 1000, userId: "payer" });
    await receive("one", 4);
    await expect(readLedger()).resolves.toMatchObject({ charged: 4 * DOLLAR });
  });

  test("only the payer can let a team use more added credits", async () => {
    const refused = { code: "FORBIDDEN" };
    await changeTeamLimit("admin", { dollars: 20 });
    await expect(
      changeTeamLimit("admin", { dollars: 21 })
    ).rejects.toMatchObject(refused);
    await expect(
      changeTeamLimit("admin", { dollars: null })
    ).rejects.toMatchObject(refused);
    await changeTeamLimit("admin", { enabled: false });
    await expect(
      changeTeamLimit("admin", { enabled: true })
    ).rejects.toMatchObject(refused);
    await changeTeamLimit("payer", { dollars: null, enabled: true });
    await changeTeamLimit("admin", { dollars: 5 });
  });

  test("refunds, disputes and corrections change the totals", async () => {
    await buy(25);
    await settle("one", await reserve("one", 16), 16);
    await expect(readCredits()).resolves.toBe(21);
    await database.client`UPDATE "billingTopUp" SET "disputedAt" = now()`;
    await expect(readCredits()).resolves.toBe(-4);
    await database.client`UPDATE "billingTopUp" SET "disputedAt" = null, "reversedCents" = 500`;
    await expect(readCredits()).resolves.toBe(16);
    await database.client`
      UPDATE "billingCreditUsageEvent" SET "topUpCostMicroCents" = 0, "chargeableCostMicroCents" = 0`;
    await expect(readCredits()).resolves.toBe(20);
    await expect(readTotals()).resolves.toStrictEqual(await readLedger());
  });
});

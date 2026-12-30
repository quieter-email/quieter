import { recordBillingCreditUsage } from "@quieter/billing/credits";
import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import { updateIncomingMailLimit } from "@quieter/billing/incoming-mail";
import {
  accountDeadline,
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  inboundMailPause,
  mailDomain,
  mailDomainCleanup,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
  unpaidIncomingMail,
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

import { runDueAccountDeadlines } from "../src/account-deadlines";
import { getBillingTotalsMigration } from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  send: vi.fn<
    (notice: { stopsAt: unknown; teamNames: string[] }) => Promise<void>
  >(),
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
      POLAR_PRODUCT_PRO_ID: "test-pro",
      QUIETER_DEPLOYMENT_ENV: "production" as const,
    },
  };
});
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Only the notice is used here.
vi.mock("@quieter/auth/email", () => ({
  UndeliverableAuthMailError: class UndeliverableAuthMailError extends Error {
    override name = "UndeliverableAuthMailError";
  },
  sendAutoTopUpFailedEmail: vi.fn<() => Promise<void>>(),
  sendInboundMailNotice: fixture.send,
}));

const tables = [
  accountDeadline,
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  inboundMailPause,
  mailDomain,
  mailDomainCleanup,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageSettings,
  unpaidIncomingMail,
  user,
];
const DAY_MS = 86_400_000;
const DOLLAR = 100_000_000;
let database: Awaited<ReturnType<typeof createTestPostgres>>;
let periodStart = new Date();
const getPeriodEnd = () => new Date(periodStart.getTime() + 30 * DAY_MS);

const startPeriod = async (at: Date) => {
  periodStart = at;
  await database.client`DELETE FROM "billingSubscription"`;
  await database.client`
    INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "plan", "provider", "createdAt", "currentPeriodStart", "currentPeriodEnd", "periodCreditAmountCents", "providerCustomerId", "providerProductId", "providerSubscriptionId", "metadata", "updatedAt")
    VALUES ('payer', 'payer', 'account', 'active', 'pro', 'polar', ${at.toISOString()}, ${at.toISOString()}, ${getPeriodEnd().toISOString()}, 2000, 'customer', 'test-pro', 'subscription', ${JSON.stringify({ quieterProduct: "pro", quieterScope: "account", quieterUserId: "payer" })}::text::jsonb, now())`;
};
/** Pro includes $20 of incoming mail and $20 of credits at customer prices. */
const receive = async (organizationId: string, dollars: number) => {
  await recordBillingCreditUsage({
    account: {
      billingOwnerUserId: "payer",
      creditAmountCents: 2000,
      currentPeriodEnd: getPeriodEnd(),
      currentPeriodStart: periodStart,
      externalCustomerId: "payer",
      organizationId,
      product: "pro",
      providerSubscriptionId: "subscription",
      scope: "account",
    },
    category: "mail",
    costMicroCents: dollars * DOLLAR,
    dedupeKey: crypto.randomUUID(),
    metadata: { direction: "inbound" },
  });
};
/** Runs what is due, with the notice that the first pass may ask for. */
const runDue = async (at = new Date()) => {
  await runDueAccountDeadlines(at);
  await runDueAccountDeadlines(at);
};
const readStopped = async () => {
  const rows = await database.client<{ id: string }[]>`
    SELECT "organizationId" AS id FROM "inboundMailPause" WHERE "pausedAt" IS NOT NULL ORDER BY 1`;
  return rows.map(({ id }) => id);
};
/** Domains whose routes were queued since the last call. */
const takeRerouted = async () => {
  const rows = await database.client<{ domain: string }[]>`
    DELETE FROM "mailDomainCleanup" RETURNING "domain"`;
  return rows.map(({ domain }) => domain).toSorted();
};
const countDeadlines = async () => {
  const rows = await database.client`SELECT 1 FROM "accountDeadline"`;
  return rows.length;
};

describe.skipIf(!canRunTestPostgres())("the limit for incoming mail", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "billingCreditUsageEvent" ("dedupeKey");
      ${getBillingTotalsMigration()}`
    );
  }, 60_000);

  beforeEach(async () => {
    fixture.database.mockReturnValue(database.database);
    fixture.send.mockReset().mockResolvedValue();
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
    await database.client`INSERT INTO "user" ("id", "email") VALUES ('payer', 'payer@example.com')`;
    await database.client`
      INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES ('one', 'One', 'payer'), ('two', 'Two', 'payer'), ('silent', 'Silent', 'payer')`;
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('1', 'one', 'payer', 'owner'), ('2', 'two', 'payer', 'owner')`;
    await database.client`
      INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status", "ownershipVerifiedAt")
      VALUES ('1', 'one', 'one.example', 'send_and_receive', 'verified', now()), ('2', 'two', 'two.example', 'send_and_receive', 'verified', now())`;
    await startPeriod(new Date(Date.now() - 10 * DAY_MS));
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("ordinary mail leaves nothing to do", async () => {
    await receive("one", 5);
    await receive("two", 5);
    await expect(countDeadlines()).resolves.toBe(0);
  });

  test("it warns once, then stops every team on the bill until the next period", async () => {
    await receive("one", 13);
    await runDue();
    await receive("two", 1);
    await runDue();
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ stopsAt: "soon", teamNames: ["One", "Two"] })
    );
    await expect(takeRerouted()).resolves.toStrictEqual([]);

    await receive("two", 7);
    await runDue();
    await receive("one", 1);
    await runDue();
    await expect(readStopped()).resolves.toStrictEqual(["one", "two"]);
    await expect(takeRerouted()).resolves.toStrictEqual([
      "one.example",
      "two.example",
    ]);
    expect(fixture.send).toHaveBeenCalledTimes(2);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: null })
    );

    const periodEnd = getPeriodEnd();
    await runDue(new Date(periodEnd.getTime() - 1000));
    await expect(readStopped()).resolves.toHaveLength(2);
    await startPeriod(new Date(Date.now() - 1000));
    await runDue(new Date(periodEnd.getTime() + 1000));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await expect(takeRerouted()).resolves.toHaveLength(2);
    await expect(countDeadlines()).resolves.toBe(0);
  });

  test("a higher limit starts mail again until it is used up too", async () => {
    await receive("one", 25);
    await runDue();
    await takeRerouted();
    await updateIncomingMailLimit({ limitCents: 1000, userId: "payer" });
    await runDue();
    await expect(readStopped()).resolves.toStrictEqual([]);
    await expect(takeRerouted()).resolves.toHaveLength(2);

    await receive("one", 12);
    await runDue();
    await expect(readStopped()).resolves.toHaveLength(2);
  });

  test("a limit without credits left does not keep mail running", async () => {
    await updateIncomingMailLimit({ limitCents: 10_000, userId: "payer" });
    await receive("one", 45);
    await runDue();
    await expect(readStopped()).resolves.toHaveLength(2);
  });

  test("a stop outlasts an ended plan and ends with the next one", async () => {
    await receive("one", 25);
    await runDue();
    await database.client`UPDATE "billingSubscription" SET "status" = 'canceled'`;
    await runDue(new Date(getPeriodEnd().getTime() + 1000));
    await expect(readStopped()).resolves.toHaveLength(2);
    await expect(countDeadlines()).resolves.toBe(0);
    await startPeriod(new Date(Date.now() - 1000));
    await scheduleAccountDeadline(database.database, {
      kind: "incomingMail",
      subjectId: "payer",
    });
    await runDue(new Date(Date.now() + 1000));
    await expect(readStopped()).resolves.toStrictEqual([]);
  });

  test("mail stops while emails fail, and the email follows later", async () => {
    fixture.send.mockRejectedValue(new Error("mail is down"));
    await receive("one", 25);
    await runDue();
    await expect(readStopped()).resolves.toHaveLength(2);
    fixture.send.mockReset().mockResolvedValue();
    await runDue(new Date(Date.now() + 2 * 60_000));
    expect(fixture.send).toHaveBeenCalledOnce();
  });

  test("workers at the same time never take the same due date", async () => {
    await receive("one", 25);
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        await runDueAccountDeadlines();
      })
    );
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        await runDueAccountDeadlines();
      })
    );
    expect(fixture.send).toHaveBeenCalledOnce();
  });

  test("a reason that appears during a run is not lost", async () => {
    await receive("one", 13);
    await runDueAccountDeadlines();
    fixture.send.mockImplementationOnce(async () => {
      await receive("one", 12);
    });
    await runDueAccountDeadlines();
    await runDue(new Date(Date.now() + 1000));
    await expect(readStopped()).resolves.toHaveLength(2);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: null })
    );
  });
});

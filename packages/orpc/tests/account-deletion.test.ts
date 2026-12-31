import {
  preflightAccountDeletion,
  requestAccountDeletion,
} from "@quieter/billing/lifecycle";
import type { syncBillingSubscription } from "@quieter/billing/subscription-sync";
import {
  accountDeadline,
  agentCredential,
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  mailbox,
  mailboxGrant,
  mailboxOwnership,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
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

type Subscription = Parameters<typeof syncBillingSubscription>[0];

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  revoke: vi.fn<(id: string) => Promise<void> | void>(),
  subscriptions: new Map<string, Subscription>(),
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
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stands in for the payment provider.
vi.mock("../../billing/src/polar.ts", () => ({
  getPolarClient: async () => {
    await Promise.resolve();
    return {
      customers: {
        getExternal: async () => {
          await Promise.resolve();
          return { id: "customer" };
        },
      },
      subscriptions: {
        get: async (id: string) => {
          await Promise.resolve();
          return fixture.subscriptions.get(id);
        },
        list: async () => {
          await Promise.resolve();
          return {
            items: [...fixture.subscriptions.values()],
            pagination: { max_page: 1 },
          };
        },
        revoke: async (id: string) => {
          await Promise.resolve();
          await fixture.revoke(id);
          const current = fixture.subscriptions.get(id);
          if (current === undefined) {
            throw new Error("No such subscription.");
          }
          const revoked = {
            ...current,
            modified_at: new Date().toISOString(),
            status: "canceled" as const,
          };
          fixture.subscriptions.set(id, revoked);
          return revoked;
        },
      },
    };
  },
}));

const tables = [
  accountDeadline,
  agentCredential,
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  mailbox,
  mailboxGrant,
  mailboxOwnership,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  user,
];
const DAY_MS = 86_400_000;
let database: Awaited<ReturnType<typeof createTestPostgres>>;

const addCredits = async (cents: number) => {
  await database.client`
    INSERT INTO "billingTopUp" ("id", "userId", "kind", "status", "amountCents", "reversedCents", "createdAt")
    VALUES (${crypto.randomUUID()}, 'payer', 'checkout', 'paid', ${cents}, 0, now())`;
};
const addSubscription = (id: string, ownerId: string) => {
  const now = Date.now();
  const subscription: Subscription = {
    cancel_at_period_end: false,
    created_at: new Date(now - DAY_MS).toISOString(),
    current_period_end: new Date(now + 29 * DAY_MS).toISOString(),
    current_period_start: new Date(now - DAY_MS).toISOString(),
    customer_id: "customer",
    id,
    metadata: {
      quieterProduct: "pro",
      quieterScope: "account",
      quieterUserId: ownerId,
    },
    modified_at: null,
    product: { metadata: {} },
    product_id: "test-pro",
    status: "active",
  };
  fixture.subscriptions.set(id, subscription);
};
const readClosing = async () => {
  const [row] = await database.client<{ account: boolean; team: boolean }[]>`
    SELECT "deletionRequestedAt" IS NOT NULL AS account,
      (SELECT "billingDeletionRequestedAt" IS NOT NULL FROM "organization") AS team
    FROM "billingAccountSettings"`;
  return row ?? { account: false, team: false };
};
const readStatus = async () => {
  const [row] = await database.client<{ status: string }[]>`
    SELECT "status" FROM "billingSubscription"`;
  return row?.status;
};

describe.skipIf(!canRunTestPostgres())("account deletion", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "billingSubscription" ("provider", "providerSubscriptionId");
      ${getBillingTotalsMigration()}`
    );
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    fixture.subscriptions.clear();
    fixture.database.mockReturnValue(database.database);
    await database.client.unsafe(
      tables
        .map((table) => createTableStatements([table]))
        .map((statement) => /"(?<name>\w+)"/u.exec(statement)?.groups?.name)
        .map((name) => `TRUNCATE "${name}";`)
        .join("")
    );
    // TRUNCATE skips the triggers that keep this in step.
    await database.client`TRUNCATE "billingCreditBalance", "billingPeriodUsage"`;
    await database.client`
      INSERT INTO "user" ("id", "email") VALUES ('payer', 'payer@example.com')`;
    await database.client`
      INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES ('team', 'team', 'payer')`;
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('member', 'team', 'payer', 'owner')`;
    await database.client`
      INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "plan", "provider", "createdAt", "currentPeriodStart", "currentPeriodEnd", "providerCustomerId", "providerProductId", "providerSubscriptionId", "metadata", "updatedAt")
      VALUES ('payer', 'payer', 'account', 'active', 'pro', 'polar', now(), now() - interval '1 day', now() + interval '29 days', 'customer', 'test-pro', 'subscription', ${JSON.stringify({ quieterProduct: "pro", quieterScope: "account", quieterUserId: "payer" })}::text::jsonb, now())`;
    addSubscription("subscription", "payer");
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("ends the plan and gives up $10 of added credits", async () => {
    await addCredits(1000);
    await expect(preflightAccountDeletion("payer")).resolves.toStrictEqual({
      blocker: null,
      endsPlan: true,
      unusedCreditCents: 1000,
    });
    expect(fixture.revoke).not.toHaveBeenCalled();
    await expect(readStatus()).resolves.toBe("active");

    await expect(requestAccountDeletion("payer")).resolves.toBeNull();
    expect(fixture.revoke).toHaveBeenCalledExactlyOnceWith("subscription");
    await expect(readStatus()).resolves.toBe("canceled");
    // Deleting asks again at a later step, and that must not fail.
    await expect(requestAccountDeletion("payer")).resolves.toBeNull();
    expect(fixture.revoke).toHaveBeenCalledOnce();
  });

  test("keeps the plan when more than $10 of added credits is left", async () => {
    await addCredits(1001);
    await expect(requestAccountDeletion("payer")).resolves.toContain("refund");
    expect(fixture.revoke).not.toHaveBeenCalled();
    await expect(readStatus()).resolves.toBe("active");
  });

  test("never ends a subscription of someone else", async () => {
    addSubscription("foreign", "someone-else");
    await expect(requestAccountDeletion("payer")).resolves.not.toBeNull();
    expect(fixture.subscriptions.get("foreign")?.status).toBe("active");
  });

  test("closes the account before it ends the plan", async () => {
    const closing: unknown[] = [];
    fixture.revoke.mockImplementation(async () => {
      closing.push(await readClosing());
    });

    await expect(requestAccountDeletion("payer")).resolves.toBeNull();
    expect(closing).toStrictEqual([{ account: true, team: true }]);
  });

  test("opens the account again when the plan could not be ended", async () => {
    fixture.revoke.mockRejectedValueOnce(new Error("unavailable"));

    await expect(requestAccountDeletion("payer")).resolves.not.toBeNull();
    await expect(readClosing()).resolves.toStrictEqual({
      account: false,
      team: false,
    });
    await expect(readStatus()).resolves.toBe("active");
    await expect(requestAccountDeletion("payer")).resolves.toBeNull();
  });
});

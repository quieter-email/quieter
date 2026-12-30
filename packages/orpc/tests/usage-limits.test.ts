import { recordInboundOrganizationMailUsage } from "@quieter/billing/organization-mail-usage";
import {
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  gmailCapturedMessage,
  gmailWatchState,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  rateLimitBucket,
  session,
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

import {
  pauseIdleGmailMailbox,
  pruneFreeGmailCopies,
  recordGmailOwnerActivity,
} from "../src/gmail-sync/free-usage";
import { enforceInboundMailLimits } from "../src/mail-domain/inbound-pause";
import { assertRoomForHeldSend } from "../src/scheduled-send/storage";
import { getBillingTotalsMigration } from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  UndeliverableAuthMailError: class UndeliverableAuthMailError extends Error {
    override name = "UndeliverableAuthMailError";
  },
  beforeSend: vi.fn<() => Promise<void>>(),
  database: vi.fn<() => PostgresJsDatabase>(),
  dispatch: vi.fn<(input: { mailboxId: string }) => void>(),
  routes: new Set<string>(),
  send: vi.fn<
    (notice: { reason: string; stopsAt: unknown; teamNames: string[] }) => void
  >(),
  stuckRoutes: new Set<string>(),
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
  UndeliverableAuthMailError: fixture.UndeliverableAuthMailError,
  sendInboundMailNotice: async (notice: {
    reason: string;
    stopsAt: unknown;
    teamNames: string[];
  }) => {
    await fixture.beforeSend();
    fixture.send(notice);
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stands in for the mail provider's routing rules.
vi.mock("../src/mail-domain/service", () => ({
  deleteMailDomainReceiptRule: async (domain: string) => {
    await Promise.resolve();
    if (fixture.stuckRoutes.has(domain)) {
      return false;
    }
    fixture.routes.delete(domain);
    return true;
  },
  ensureReceiptRule: async (domain: string) => {
    await Promise.resolve();
    fixture.routes.add(domain);
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Records wakes without a dispatch worker.
vi.mock("../src/mail-dispatch", () => ({
  enqueueMailDispatch: async (
    _database: unknown,
    input: { mailboxId: string }
  ) => {
    await Promise.resolve();
    fixture.dispatch(input);
    return true;
  },
}));

const tables = [
  agentInbox,
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  billingTopUp,
  gmailCapturedMessage,
  gmailWatchState,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  rateLimitBucket,
  session,
  user,
];

let database: Awaited<ReturnType<typeof createTestPostgres>>;
const start = new Date("2026-06-01T12:00:00Z");
const days = (count: number) => new Date(start.getTime() + count * 86_400_000);
const run = async (now: Date, checkStorage = true) => {
  await enforceInboundMailLimits({ checkStorage, clock: () => now });
};

const addTeam = async (id: string, payer: string) => {
  await database.client`
    INSERT INTO "user" ("id", "email") VALUES (${payer}, ${`${payer}@example.com`})
    ON CONFLICT DO NOTHING`;
  await database.client`
    INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES (${id}, ${id}, ${payer})`;
  await database.client`
    INSERT INTO "member" ("id", "organizationId", "userId", "role")
    VALUES (${crypto.randomUUID()}, ${id}, ${payer}, 'owner')`;
};
const addDomain = async (team: string, domain: string) => {
  await database.client`
    INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status", "ownershipVerifiedAt")
    VALUES (${domain}, ${team}, ${domain}, 'send_and_receive', 'verified', now())`;
  fixture.routes.add(domain);
};
const hold = async (
  bytes: number,
  deliveryKind: "scheduled" | "undo" = "undo"
) => {
  await assertRoomForHeldSend({
    bytes,
    deliveryKind,
    organizationId: "one",
    userId: "payer",
  });
};
const makePro = async (userId: string) => {
  await database.client`
    INSERT INTO "billingEntitlementOverride" ("id", "userId", "plan", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${userId}, 'pro', now())`;
};
const subscribe = async (
  userId: string,
  input: { createdAt: Date; periodStart: Date; status: string }
) => {
  await database.client`
    INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "plan", "provider", "createdAt", "currentPeriodStart", "currentPeriodEnd", "periodCreditAmountCents", "providerCustomerId", "providerProductId", "providerSubscriptionId", "metadata", "updatedAt")
    VALUES (${userId}, ${userId}, 'account', ${input.status}, 'pro', 'polar', ${input.createdAt.toISOString()}, ${input.periodStart.toISOString()}, ${new Date(input.periodStart.getTime() + 30 * 86_400_000).toISOString()}, 2000, 'customer', 'test-pro', ${userId}, ${JSON.stringify({ quieterProduct: "pro", quieterScope: "account", quieterUserId: userId })}::text::jsonb, now())`;
};
const receive = async (
  team: string,
  dollars: number,
  at: Date,
  paidBy?: string
) => {
  const id = crypto.randomUUID();
  if (paidBy !== undefined) {
    await database.client`
      INSERT INTO "billingCreditUsageEvent" ("id", "dedupeKey", "userId", "costMicroCents", "chargeableCostMicroCents")
      VALUES (${id}, ${`mail:${id}`}, ${paidBy}, ${dollars * 100_000_000}, 0)`;
  }
  await database.client`
    INSERT INTO "organizationMailUsageEvent" ("id", "organizationId", "direction", "createdAt", "dedupeKey", "includedSesCostMicroCents")
    VALUES (${id}, ${team}, 'inbound', ${at.toISOString()}, ${id}, ${dollars * 100_000_000})`;
};

const addGmail = async (owner: string, team: string) => {
  await database.client`
    INSERT INTO "mailbox" ("id", "organizationId", "ownerUserId", "provider")
    VALUES (${owner}, ${team}, ${owner}, 'gmail')`;
  await database.client`
    INSERT INTO "gmailWatchState" ("mailboxId", "createdAt") VALUES (${owner}, ${start.toISOString()})`;
};

describe.skipIf(!canRunTestPostgres())("usage limits", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
${getBillingTotalsMigration()}`
    );
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    fixture.send.mockReset();
    fixture.beforeSend.mockReset().mockResolvedValue();
    fixture.database.mockReturnValue(database.database);
    fixture.routes.clear();
    fixture.stuckRoutes.clear();
    await database.client.unsafe(
      createTableStatements(tables)
        .split("\n")
        .map((statement) => /"(?<name>\w+)"/u.exec(statement)?.groups?.name)
        .map((name) => `TRUNCATE "${name}";`)
        .join("")
    );
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("mail keeps arriving for 30 days after a plan ends, with two warnings", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await run(start);
    await run(days(1));
    await run(days(23));
    await run(days(29));
    expect(fixture.routes).toStrictEqual(new Set(["a.example"]));
    expect(fixture.send).toHaveBeenCalledTimes(2);

    await run(days(30));
    expect(fixture.routes).toStrictEqual(new Set());
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "plan", stopsAt: null })
    );

    await makePro("payer");
    await run(days(31));
    expect(fixture.routes).toStrictEqual(new Set(["a.example"]));
  });

  test("a late final warning still leaves five days", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await run(start);
    await run(days(40));
    await run(days(44));
    expect(fixture.routes.size).toBe(1);
    await run(days(45));
    expect(fixture.routes.size).toBe(0);
  });

  test("nothing stops when the warning cannot be sent", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    fixture.send.mockImplementation(() => {
      throw new Error("mail is down");
    });
    await expect(run(start)).rejects.toThrow("Incoming mail limits failed");
    await expect(run(days(60))).rejects.toThrow("Incoming mail limits failed");
    expect(fixture.routes.size).toBe(1);
  });

  test("a flood stops even while warnings cannot be sent", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    fixture.send.mockImplementation(() => {
      throw new Error("mail is down");
    });
    await receive("team", 30, start);
    await expect(run(start)).rejects.toThrow("Incoming mail limits failed");
    expect(fixture.routes.size).toBe(1);
    await expect(run(start)).rejects.toThrow("Incoming mail limits failed");
    expect(fixture.routes.size).toBe(0);
  });

  test("a stalled renewal keeps mail arriving until a flood", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await subscribe("payer", {
      createdAt: days(-31),
      periodStart: days(-31),
      status: "active",
    });
    await receive("team", 12, start);
    await run(start);
    await run(days(1));
    expect(fixture.send).not.toHaveBeenCalled();
    await receive("team", 15, days(1));
    await run(days(1));
    await run(days(1));
    expect(fixture.routes.size).toBe(0);
  });

  test("credits held by a running request do not stop incoming mail", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    await subscribe("payer", {
      createdAt: yesterday,
      periodStart: yesterday,
      status: "active",
    });
    await receive("team", 12, now);
    await database.client`
      INSERT INTO "aiCreditReservation" ("id", "groupId", "billingUserId", "organizationId", "status", "reservedCostMicroCents", "account", "createdAt")
      VALUES ('held', 'held', 'payer', 'team', 'reserved', 2000000000, '{"scope":"account"}', ${now.toISOString()})`;
    await run(now);
    await run(new Date(now.getTime() + 3_600_000));
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.routes.size).toBe(1);
  });

  test("an address that can never receive the warning does not prevent the stop", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    fixture.send.mockImplementation(() => {
      throw new fixture.UndeliverableAuthMailError();
    });
    await receive("team", 12, start);
    await run(start);
    expect(fixture.routes.size).toBe(1);
    await run(new Date(start.getTime() + 3_600_000));
    expect(fixture.routes.size).toBe(0);
  });

  test("paid teams are left alone, and many endings at once need a person", async () => {
    await addTeam("paid", "payer");
    await addDomain("paid", "paid.example");
    await makePro("payer");
    await run(start);
    expect(fixture.send).not.toHaveBeenCalled();

    for (let index = 0; index < 26; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addTeam(`team-${index}`, `payer-${index}`);
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addDomain(`team-${index}`, `${index}.example`);
    }
    await expect(run(start)).rejects.toThrow("Too many teams");
    expect(fixture.send).not.toHaveBeenCalled();
  });

  test("unpaid volume stops within hours instead of 30 days", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await receive("team", 12, start);
    await run(start);
    expect(fixture.routes.size).toBe(1);
    await run(new Date(start.getTime() + 3_600_000));
    expect(fixture.routes.size).toBe(0);

    // The volume leaves the 30-day window. The ended plan keeps its own clock.
    await run(days(29.9));
    expect(fixture.routes.size).toBe(0);
    await run(days(30.1));
    expect(fixture.routes.size).toBe(1);
  });

  test("one bill with many teams cannot hold up its own stop", async () => {
    for (let index = 0; index < 12; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addTeam(`team-${index}`, "payer");
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addDomain(`team-${index}`, `${index}.example`);
    }
    await receive("team-0", 12, start);
    await run(start);
    await run(days(0.1));
    expect(fixture.routes.size).toBe(0);
  });

  test("a half-finished stop is undone when the plan comes back", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await addDomain("team", "b.example");
    await run(start);
    await run(days(23));
    fixture.stuckRoutes.add("b.example");
    await expect(run(days(30))).rejects.toThrow("Incoming mail limits failed");
    expect(fixture.routes).toStrictEqual(new Set(["b.example"]));

    await makePro("payer");
    await run(days(31));
    expect(fixture.routes).toStrictEqual(new Set(["a.example", "b.example"]));
  });

  test("a renewal that is still being confirmed or retried is not an ended plan", async () => {
    for (const status of ["active", "past_due"]) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addTeam(status, status);
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addDomain(status, `${status}.example`);
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await subscribe(status, {
        createdAt: days(-60),
        periodStart: days(-30),
        status,
      });
    }
    await run(start);
    await run(days(40));
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.routes.size).toBe(2);
  });

  test("unpaid mail stays with the payer it arrived under", async () => {
    await addTeam("team", "before");
    await addDomain("team", "a.example");
    await receive("team", 12, start, "before");
    await database.client`INSERT INTO "user" ("id", "email") VALUES ('after', 'after@example.com')`;
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('after', 'team', 'after', 'owner')`;
    await database.client`
      UPDATE "organization" SET "billingOwnerUserId" = 'after', "billingOwnerChangedAt" = ${days(1).toISOString()}`;
    await run(days(2));
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "plan" })
    );

    await receive("team", 12, days(2), "after");
    await run(days(2));
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "usage" })
    );
  });

  test("a new payer does not inherit a stop for old debt", async () => {
    await addTeam("team", "before");
    await addDomain("team", "a.example");
    await receive("team", 12, start, "before");
    await run(start);
    await run(days(0.1));
    expect(fixture.routes.size).toBe(0);

    await addTeam("own", "after");
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES ('after', 'team', 'after', 'owner')`;
    await database.client`
      UPDATE "organization" SET "billingOwnerUserId" = 'after', "billingOwnerChangedAt" = ${days(1).toISOString()} WHERE "id" = 'team'`;
    await receive("team", 12, days(1), "after");
    await run(days(2));
    // Their own debt gets its own notice before anything stops.
    expect(fixture.routes).toStrictEqual(new Set(["a.example"]));
    fixture.send.mockClear();
    await run(days(2.1));
    expect(fixture.routes.size).toBe(1);
    expect(fixture.send).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "usage", stopsAt: "soon" })
    );
    await run(days(2.2));
    expect(fixture.routes.size).toBe(0);
  });

  test("a notice does not count for a payer who took over while it was sent", async () => {
    await addTeam("team", "before");
    await addDomain("team", "a.example");
    await receive("team", 12, start);
    fixture.beforeSend.mockImplementation(async () => {
      await database.client`
        UPDATE "organization" SET "billingOwnerUserId" = 'after', "billingOwnerChangedAt" = ${start.toISOString()}`;
    });
    await run(start);
    const pauses = await database.client`SELECT 1 FROM "inboundMailPause"`;
    expect(pauses).toHaveLength(0);
  });

  test("a renewal during the last check keeps mail arriving", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    const now = new Date();
    const hour = 3_600_000;
    await subscribe("payer", {
      createdAt: now,
      periodStart: new Date(now.getTime() - 10 * 24 * hour),
      status: "active",
    });
    await database.client`UPDATE "billingSubscription" SET "periodCreditAmountCents" = 0`;
    await receive("team", 12, now, "payer");
    await run(now);

    // The renewal commits while the stop waits for the payer's lock.
    const renewal = database.client.begin(async (sql) => {
      await sql`SELECT 1 FROM "user" WHERE "id" = 'payer' FOR UPDATE`;
      await vi.waitFor(async () => {
        const waiting = await sql`SELECT 1 FROM pg_locks WHERE NOT granted`;
        expect(waiting.length).toBeGreaterThan(0);
      }, 10_000);
      await sql`
        UPDATE "billingSubscription" SET "periodCreditAmountCents" = 2000, "currentPeriodStart" = ${now.toISOString()}`;
    });
    await Promise.all([run(new Date(now.getTime() + 2 * hour)), renewal]);
    expect(fixture.routes).toStrictEqual(new Set(["a.example"]));
  });

  test("recorded mail remembers that access was unlimited", async () => {
    await addTeam("team", "payer");
    await makePro("payer");
    await database.client`
      CREATE UNIQUE INDEX ON "organizationMailUsageEvent" ("dedupeKey")`;
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('hosted', 'team', 'managed')`;
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "direction", "providerMessageId", "headers")
      VALUES ('message', 'hosted', 'inbound', 'provider', '[{"name":"to","source":"envelope","value":"a@a.example"}]'::jsonb)`;
    await recordInboundOrganizationMailUsage({
      hasVerifiedReceiptTime: true,
      mailboxIds: ["hosted"],
      messageSizeBytes: 1000,
      providerMessageId: "provider",
      receivedAt: new Date(),
    });
    const [event] = await database.client<
      { metadata: Record<string, unknown> }[]
    >`SELECT "metadata" FROM "organizationMailUsageEvent"`;
    expect(event?.metadata).toMatchObject({ unlimitedAccess: true });
  });

  test("a plan that starts during the run is not stopped", async () => {
    await addTeam("one", "first");
    await addDomain("one", "one.example");
    await addTeam("two", "second");
    await addDomain("two", "two.example");
    await run(start);
    await run(days(23));
    // The first stop's email goes out before the second team is stopped.
    fixture.beforeSend.mockImplementationOnce(async () => {
      await makePro("second");
    });
    await run(days(30));
    expect(fixture.routes).toStrictEqual(new Set(["two.example"]));
  });

  test("mail received during unlimited access is never owed", async () => {
    await addTeam("team", "payer");
    await addDomain("team", "a.example");
    await receive("team", 12, start);
    await database.client`
      UPDATE "organizationMailUsageEvent" SET "metadata" = '{"unlimitedAccess": true}'::jsonb`;
    await run(start);
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "plan" })
    );
  });

  test("final warnings name the day each team stops", async () => {
    await addTeam("one", "payer");
    await addDomain("one", "one.example");
    await run(start);
    await addTeam("two", "payer");
    await addDomain("two", "two.example");
    await run(days(4));
    fixture.send.mockClear();
    await run(days(27));
    expect(
      fixture.send.mock.calls.map(([{ stopsAt, teamNames }]) => [
        teamNames,
        stopsAt,
      ])
    ).toStrictEqual([
      [["one"], days(32)],
      [["two"], days(34)],
    ]);
    await run(days(33));
    expect(fixture.routes).toStrictEqual(new Set(["two.example"]));
  });

  test("a file shared by several messages counts once toward storage", async () => {
    await addTeam("one", "payer");
    await addDomain("one", "one.example");
    await makePro("payer");
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('one', 'one', 'managed')`;
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawObjectKey", "rawSizeBytes")
      SELECT 'message-' || copy || '-' || file, 'one', 'file-' || file, 2000000000
      FROM generate_series(1, 2) copy, generate_series(1, 15) file`;
    await database.client`
      INSERT INTO "organizationApiMailMessage" ("id", "organizationId", "rawObjectKey", "rawSizeBytes")
      SELECT 'sent-' || file, 'one', 'file-' || file, 2000000000
      FROM generate_series(1, 15) file`;
    await run(start);
    expect(fixture.send).not.toHaveBeenCalled();
    await database.client`
      UPDATE "organizationApiMailMessage" SET "rawObjectKey" = "id"`;
    await run(days(1));
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "storage", stopsAt: "never" })
    );
  });

  test("messages that share a file count the text they store again", async () => {
    await addTeam("one", "payer");
    await addDomain("one", "one.example");
    await makePro("payer");
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('one', 'one', 'managed')`;
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawObjectKey", "rawSizeBytes", "providerMessageId", "bodyText")
      SELECT 'message-' || file, 'one', 'file-' || file, 2000000000 - 1000, 'original:' || file, repeat('a', 1900)
      FROM generate_series(1, 25) file`;
    await run(start);
    expect(fixture.send).not.toHaveBeenCalled();
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawObjectKey", "rawSizeBytes", "providerMessageId", "bodyText")
      SELECT 'copy-' || copy, 'one', 'file-1', 2000000000 - 1000, 'imap-copy:' || copy, repeat('a', 1900)
      FROM generate_series(1, 20) copy`;
    await run(start);
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "storage" })
    );
  });

  test("an API email shown in a mailbox counts the text of both rows", async () => {
    await addTeam("one", "payer");
    await addDomain("one", "one.example");
    await makePro("payer");
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('one', 'one', 'managed')`;
    await database.client`
      INSERT INTO "organizationApiMailMessage" ("id", "organizationId", "rawObjectKey", "rawSizeBytes", "bodyText")
      SELECT 'sent-' || file, 'one', 'file-' || file, 2000000000 - 1000, repeat('a', 1900)
      FROM generate_series(1, 25) file`;
    await run(start);
    expect(fixture.send).not.toHaveBeenCalled();
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawObjectKey", "rawSizeBytes", "providerMessageId", "bodyText")
      SELECT 'copy-' || file, 'one', 'file-' || file, 2000000000 - 1000, 'copy:' || file, repeat('a', 1900)
      FROM generate_series(1, 25) file`;
    await run(start);
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "storage", stopsAt: "never" })
    );
  });

  test("a team without storage can hold sends only up to a daily amount", async () => {
    await addTeam("one", "payer");
    await hold(60_000_000);
    await expect(hold(60_000_000)).rejects.toMatchObject({ code: "FORBIDDEN" });
    // The refused message used nothing up.
    await hold(30_000_000);
    await expect(hold(1_000_000, "scheduled")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await makePro("payer");
    await expect(hold(60_000_000)).resolves.toBeUndefined();
  });

  test("a bill over its storage counts mail from every team and stops after 30 days", async () => {
    await addTeam("one", "payer");
    await addTeam("two", "payer");
    await addDomain("one", "one.example");
    await makePro("payer");
    for (const team of ["one", "two"]) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES (${team}, ${team}, 'managed')`;
      for (let index = 0; index < 15; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
        await database.client`
          INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawSizeBytes")
          VALUES (${crypto.randomUUID()}, ${team}, 2000000000)`;
      }
    }
    await run(start, false);
    expect(fixture.send).not.toHaveBeenCalled();
    await run(start);
    await run(days(23));
    await run(days(29));
    expect(fixture.routes.size).toBe(1);
    await run(days(30));
    expect(fixture.routes.size).toBe(0);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "storage", stopsAt: null })
    );
    await database.client`DELETE FROM "managedMailMessage" WHERE "mailboxId" = 'two'`;
    await run(days(31));
    expect(fixture.routes.size).toBe(1);
    const pauses = await database.client`SELECT * FROM "inboundMailPause"`;
    expect(pauses).toHaveLength(0);
  });

  test("API email over the storage limit never stops mail", async () => {
    await addTeam("one", "payer");
    await addDomain("one", "one.example");
    await makePro("payer");
    await database.client`
      INSERT INTO "organizationApiMailMessage" ("id", "organizationId", "rawObjectKey", "rawSizeBytes")
      SELECT 'sent-' || file, 'one', 'file-' || file, 2000000000
      FROM generate_series(1, 30) file`;
    for (const day of [0, 23, 30, 60]) {
      // oxlint-disable-next-line no-await-in-loop -- Each run builds on the previous one.
      await run(days(day));
    }
    expect(fixture.routes.size).toBe(1);
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "storage", stopsAt: "never" })
    );

    // Hosted mail grows past the limit, so the 30 days start with a new notice.
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('box', 'one', 'managed')`;
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawSizeBytes")
      SELECT 'hosted-' || file, 'box', 2000000000 FROM generate_series(1, 30) file`;
    await run(days(60));
    await run(days(61));
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "storage", stopsAt: days(91) })
    );
    await run(days(84));
    await run(days(90));
    expect(fixture.routes.size).toBe(1);

    // Space is freed while the stop waits for the team.
    const { stopping } = await database.client.begin(async (transaction) => {
      await transaction`SELECT 1 FROM "organization" WHERE "id" = 'one' FOR UPDATE`;
      const stop = run(days(91));
      const isWaiting = async () => {
        const [row] = await transaction<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted) AS "waiting"`;
        return row?.waiting;
      };
      await expect
        .poll(isWaiting, { interval: 20, timeout: 10_000 })
        .toBeTruthy();
      await transaction`DELETE FROM "managedMailMessage"`;
      return { stopping: stop };
    });
    await stopping;
    expect(fixture.routes.size).toBe(1);
  });

  test("Gmail sync pauses for an idle Free account and resumes on return", async () => {
    await addTeam("team", "free");
    await addGmail("free", "team");
    await expect(pauseIdleGmailMailbox("free", days(29))).resolves.toBeFalsy();
    await expect(pauseIdleGmailMailbox("free", days(31))).resolves.toBeTruthy();

    await recordGmailOwnerActivity("free", days(32));
    expect(fixture.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ mailboxId: "free" })
    );
    await expect(pauseIdleGmailMailbox("free", days(33))).resolves.toBeFalsy();
    await expect(pauseIdleGmailMailbox("free", days(63))).resolves.toBeTruthy();

    await makePro("free");
    await expect(pauseIdleGmailMailbox("free", days(64))).resolves.toBeFalsy();
  });

  test("a recent session or a paying team keeps Gmail sync running", async () => {
    await addTeam("funded", "payer");
    await makePro("payer");
    await addGmail("teammate", "funded");
    await expect(
      pauseIdleGmailMailbox("teammate", days(90))
    ).resolves.toBeFalsy();

    await addTeam("team", "free");
    await addGmail("free", "team");
    await database.client`
      INSERT INTO "session" ("id", "userId", "updatedAt") VALUES ('s', 'free', ${days(80).toISOString()})`;
    await expect(pauseIdleGmailMailbox("free", days(90))).resolves.toBeFalsy();
  });

  test("only old copies on Free accounts are removed", async () => {
    await addTeam("team", "free");
    await addGmail("free", "team");
    await addTeam("lapsed", "lapsed");
    await addGmail("lapsed", "lapsed");
    await database.client`
      INSERT INTO "billingSubscription" ("id", "userId", "currentPeriodEnd")
      VALUES ('sub', 'lapsed', ${days(80).toISOString()})`;
    await addTeam("unconfirmed", "unconfirmed");
    await addGmail("unconfirmed", "unconfirmed");
    await subscribe("unconfirmed", {
      createdAt: start,
      periodStart: start,
      status: "active",
    });
    for (const owner of ["free", "lapsed", "unconfirmed"]) {
      for (const [messageId, at] of [
        ["old", start],
        ["new", days(50)],
      ] as const) {
        // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
        await database.client`
          INSERT INTO "gmailCapturedMessage" ("mailboxId", "messageId", "capturedAt")
          VALUES (${owner}, ${messageId}, ${at.toISOString()})`;
      }
    }
    await pruneFreeGmailCopies(days(100));
    const kept = await database.client<
      { mailboxId: string; messageId: string }[]
    >`SELECT "mailboxId", "messageId" FROM "gmailCapturedMessage" ORDER BY 1, 2`;
    expect(
      kept.map(({ mailboxId, messageId }) => `${mailboxId}:${messageId}`)
    ).toStrictEqual([
      "free:new",
      "lapsed:new",
      "lapsed:old",
      "unconfirmed:new",
      "unconfirmed:old",
    ]);
  });
});

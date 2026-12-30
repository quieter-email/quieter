import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import {
  getBillSubjectId,
  recordUnpaidIncomingMail,
} from "@quieter/billing/incoming-mail";
import { recordInboundOrganizationMailUsage } from "@quieter/billing/organization-mail-usage";
import { assertHostedStorageRoom } from "@quieter/billing/plan-capacity";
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
  mailbox,
  mailDomain,
  mailDomainCleanup,
  managedMailMessage,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  rateLimitBucket,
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
import {
  getBillingTotalsMigration,
  getMailStorageMigration,
} from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

type Notice = {
  email: string;
  reason: string;
  stopsAt: unknown;
  teamNames: string[];
};
const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  send: vi.fn<(notice: Notice) => Promise<void>>(),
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
  mailbox,
  mailDomain,
  mailDomainCleanup,
  managedMailMessage,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  rateLimitBucket,
  unpaidIncomingMail,
  user,
];
const DAY_MS = 86_400_000;
/** One dollar at customer prices, which are twice the provider's. */
const DOLLAR_OF_COST = 50_000_000;
let database: Awaited<ReturnType<typeof createTestPostgres>>;
let start = new Date();
const days = (count: number) => new Date(start.getTime() + count * DAY_MS);

const addUser = async (id: string) => {
  await database.client`
    INSERT INTO "user" ("id", "email") VALUES (${id}, ${`${id}@example.com`}) ON CONFLICT DO NOTHING`;
};
/** A team with its own domain, named after the team. */
const addTeam = async (id: string, payer: string | null, owner = payer) => {
  await addUser(owner ?? "owner");
  await database.client`
    INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES (${id}, ${id}, ${payer})`;
  await database.client`
    INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES (${id}, ${id}, ${owner}, 'owner')`;
  await database.client`
    INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status", "ownershipVerifiedAt")
    VALUES (${id}, ${id}, ${`${id}.example`}, 'send_and_receive', 'verified', now())`;
};
const setPlan = async (userId: string, status: string, endsAt = days(20)) => {
  await database.client`DELETE FROM "billingSubscription" WHERE "userId" = ${userId}`;
  await database.client`
    INSERT INTO "billingSubscription" ("id", "userId", "scope", "status", "plan", "provider", "createdAt", "currentPeriodStart", "currentPeriodEnd", "periodCreditAmountCents", "providerCustomerId", "providerProductId", "providerSubscriptionId", "metadata", "updatedAt")
    VALUES (${userId}, ${userId}, 'account', ${status}, 'pro', 'polar', ${days(-10).toISOString()}, ${new Date(endsAt.getTime() - 30 * DAY_MS).toISOString()}, ${endsAt.toISOString()}, 2000, 'customer', 'test-pro', ${userId}, ${JSON.stringify({ quieterProduct: "pro", quieterScope: "account", quieterUserId: userId })}::text::jsonb, now())`;
};
/** What a subscription event or a new payer asks for. */
const lookAt = async (subjectId: string, dueAt = start) => {
  for (const kind of ["plan", "incomingMail"] as const) {
    // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
    await scheduleAccountDeadline(database.database, {
      dueAt,
      kind,
      subjectId,
    });
  }
};
/** Runs what is due, with the notice that the first pass may ask for. */
const runDue = async (at: Date) => {
  await runDueAccountDeadlines(at);
  await runDueAccountDeadlines(at);
};
const takeOver = async (team: string, payer: string, at: Date) => {
  await addUser(payer);
  await database.client`
    UPDATE "organization" SET "billingOwnerUserId" = ${payer}, "billingOwnerChangedAt" = ${at.toISOString()} WHERE "id" = ${team}`;
  await database.client`
    UPDATE "member" SET "userId" = ${payer} WHERE "organizationId" = ${team}`;
  await lookAt(payer, at);
};
const readStopped = async () => {
  const rows = await database.client<{ id: string }[]>`
    SELECT DISTINCT "organizationId" AS id FROM "inboundMailPause" WHERE "pausedAt" IS NOT NULL ORDER BY 1`;
  return rows.map(({ id }) => id);
};
const readDueDate = async (kind: string) => {
  const [row] = await database.client<{ dueAt: Date }[]>`
    SELECT "dueAt" AT TIME ZONE 'UTC' AS "dueAt" FROM "accountDeadline" WHERE "kind" = ${kind}`;
  return row?.dueAt ?? null;
};
/** Domains whose routes were queued since the last call. */
const takeRerouted = async () => {
  const rows = await database.client<{ domain: string }[]>`
    DELETE FROM "mailDomainCleanup" RETURNING "domain"`;
  return rows.map(({ domain }) => domain).toSorted();
};
/** Stores files of up to 2 GB each. Pro has room for 50 GB. */
const store = async (mailboxId: string, gigabytes: number, name = "file") => {
  await database.client`
    INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES (${mailboxId}, ${mailboxId}, 'managed') ON CONFLICT DO NOTHING`;
  await database.client`
    INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawSizeBytes")
    SELECT ${`${mailboxId}-${name}-`} || file, ${mailboxId}, 1000000000 FROM generate_series(1, ${gigabytes}::int) file`;
};
const readStored = async () => {
  const [row] = await database.client<{ bytes: string }[]>`
    SELECT coalesce(sum("bytes"), 0) AS bytes FROM "mailboxStorage"`;
  return Number(row?.bytes);
};
const receiveUnpaid = async (subjectId: string, dollars: number) => {
  await database.database.transaction(async (transaction) => {
    await recordUnpaidIncomingMail(transaction, {
      sesCostMicroCents: dollars * DOLLAR_OF_COST,
      subjectId,
    });
  });
};

describe.skipIf(!canRunTestPostgres())("what stops incoming mail", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "billingCreditUsageEvent" ("dedupeKey");
      CREATE UNIQUE INDEX ON "organizationMailUsageEvent" ("dedupeKey");
      ${getBillingTotalsMigration()}
      ${getMailStorageMigration()}`
    );
  }, 60_000);

  beforeEach(async () => {
    start = new Date();
    fixture.database.mockReturnValue(database.database);
    fixture.send.mockReset().mockResolvedValue();
    const names = tables.map(
      (table) =>
        /"(?<name>\w+)"/u.exec(createTableStatements([table]))?.groups?.name
    );
    await database.client.unsafe(
      `TRUNCATE ${[...names, "billingCreditBalance", "billingPeriodUsage", "mailboxStorage"].map((name) => `"${name}"`).join(", ")}`
    );
    await addTeam("one", "payer");
    await addTeam("two", "payer");
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("a running plan is looked at once per period", async () => {
    await setPlan("payer", "active");
    await lookAt("payer");
    await runDue(start);
    const next = await readDueDate("plan");
    expect(next?.getTime()).toBeGreaterThan(days(20).getTime());
    expect(next?.getTime()).toBeLessThan(days(21).getTime());
    expect(fixture.send).not.toHaveBeenCalled();
  });

  test("mail stops 30 days after a plan ended, with two warnings, and returns with a plan", async () => {
    await setPlan("payer", "canceled", start);
    await lookAt("payer");
    await runDue(start);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: days(30), teamNames: ["one", "two"] })
    );
    await runDue(days(22));
    expect(fixture.send).toHaveBeenCalledOnce();
    await runDue(days(23));
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: days(30) })
    );
    await runDue(days(29));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await runDue(days(30));
    await expect(readStopped()).resolves.toStrictEqual(["one", "two"]);
    await expect(takeRerouted()).resolves.toStrictEqual([
      "one.example",
      "two.example",
    ]);
    expect(fixture.send).toHaveBeenCalledTimes(3);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: null })
    );
    await expect(readDueDate("plan")).resolves.toBeNull();

    await setPlan("payer", "active");
    await lookAt("payer", days(40));
    await runDue(days(40));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await expect(takeRerouted()).resolves.toHaveLength(2);
  });

  test("a late final warning still leaves five days", async () => {
    await lookAt("payer");
    await runDue(start);
    await runDue(days(40));
    await runDue(days(44));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await runDue(days(45));
    await expect(readStopped()).resolves.toHaveLength(2);
  });

  test("the 30 days start only once the warning is out", async () => {
    fixture.send.mockRejectedValue(new Error("mail is down"));
    await lookAt("payer");
    await runDue(start);
    fixture.send.mockReset().mockResolvedValue();
    await runDue(days(10));
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: days(40) })
    );
  });

  test.each(["active", "past_due"])(
    "a renewal that is still open (%s) is not an ended plan",
    async (status) => {
      await setPlan("payer", status, days(-0.001));
      await lookAt("payer");
      await runDue(start);
      expect(fixture.send).not.toHaveBeenCalled();
      await expect(readDueDate("plan")).resolves.not.toBeNull();
    }
  );

  test("a plan that starts while the warning goes out leaves no notice", async () => {
    await lookAt("payer");
    fixture.send.mockImplementationOnce(async () => {
      await setPlan("payer", "active");
    });
    await runDue(start);
    const pauses = await database.client`SELECT 1 FROM "inboundMailPause"`;
    expect(pauses).toHaveLength(0);
  });

  test("a new payer gets a full notice, or their plan starts mail again", async () => {
    await lookAt("payer");
    await runDue(start);
    await runDue(days(23));
    await takeOver("one", "second", days(25));
    await runDue(days(30));
    await expect(readStopped()).resolves.toStrictEqual(["two"]);
    expect(fixture.send).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "second@example.com",
        stopsAt: days(60),
        teamNames: ["one"],
      })
    );

    await setPlan("third", "active");
    await takeOver("two", "third", days(31));
    await runDue(days(31));
    await expect(readStopped()).resolves.toStrictEqual([]);
  });

  test("many plans that end at once wait for a person", async () => {
    for (let index = 0; index < 55; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addTeam(`team${index}`, `payer${index}`);
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await lookAt(`payer${index}`);
    }
    // oxlint-disable-next-line no-await-in-loop -- Each run takes the next page.
    while (await runDueAccountDeadlines(start)) {
      // Everything due is claimed.
    }
    expect(fixture.send).toHaveBeenCalledTimes(50);
  });

  test("the owners are told when nobody pays for a team", async () => {
    await addTeam("three", null, "owner");
    const subjectId = getBillSubjectId({
      billingOwnerUserId: null,
      id: "three",
    });
    await lookAt(subjectId);
    await runDue(start);
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        email: "owner@example.com",
        teamNames: ["three"],
      })
    );
    await receiveUnpaid(subjectId, 11);
    await runDue(days(1));
    await expect(readStopped()).resolves.toStrictEqual(["three"]);
  });

  test("the first message without a plan finds an ending that nobody reported", async () => {
    await receiveUnpaid("payer", 0.01);
    await runDue(new Date());
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ teamNames: ["one", "two"] })
    );
    const next = await readDueDate("plan");
    await receiveUnpaid("payer", 0.01);
    await expect(readDueDate("plan")).resolves.toStrictEqual(next);
  });

  test("unpaid mail warns, stops, and is forgotten with the next plan", async () => {
    await receiveUnpaid("payer", 4);
    await expect(readDueDate("incomingMail")).resolves.toBeNull();
    await receiveUnpaid("payer", 2);
    await runDue(new Date());
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopsAt: "soon" })
    );
    await receiveUnpaid("payer", 3);
    await expect(readDueDate("incomingMail")).resolves.toBeNull();
    await receiveUnpaid("payer", 1);
    await runDue(new Date());
    await expect(readStopped()).resolves.toStrictEqual(["one", "two"]);

    // The debt stays with the payer it arrived under.
    await takeOver("two", "second", new Date());
    await runDue(new Date());
    await expect(readStopped()).resolves.toStrictEqual(["one"]);

    await setPlan("payer", "active");
    await lookAt("payer");
    await runDue(new Date());
    await expect(readStopped()).resolves.toStrictEqual([]);
    const unpaid = await database.client`SELECT 1 FROM "unpaidIncomingMail"`;
    expect(unpaid).toHaveLength(0);
  });

  test("only mail without a plan counts as unpaid", async () => {
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('hosted', 'one', 'managed')`;
    const receive = async (id: string) => {
      await database.client`
        INSERT INTO "managedMailMessage" ("id", "mailboxId", "direction", "providerMessageId", "headers")
        VALUES (${id}, 'hosted', 'inbound', ${id}, '[{"name":"to","source":"envelope","value":"a@one.example"}]'::jsonb)`;
      // A repeated delivery counts once.
      for (let pass = 0; pass < 2; pass += 1) {
        // oxlint-disable-next-line no-await-in-loop -- The repeat follows the first delivery.
        await recordInboundOrganizationMailUsage({
          hasVerifiedReceiptTime: true,
          mailboxIds: ["hosted"],
          messageSizeBytes: 1000,
          providerMessageId: id,
          receivedAt: new Date(),
        });
      }
      const rows = await database.client<{ cost: string }[]>`
        SELECT "costMicroCents" AS cost FROM "unpaidIncomingMail" WHERE "subjectId" = 'payer'`;
      return Number(rows[0]?.cost ?? 0);
    };
    await setPlan("payer", "active");
    await expect(receive("paid")).resolves.toBe(0);
    await setPlan("payer", "canceled", start);
    const first = await receive("first");
    expect(first).toBeGreaterThan(0);
    await expect(receive("second")).resolves.toBe(first * 2);
  });

  test("one email to two teams counts for both when it arrives twice", async () => {
    await setPlan("payer", "canceled", start);
    await takeOver("two", "second", start);
    for (const team of ["one", "two"]) {
      // oxlint-disable-next-line no-await-in-loop -- The second delivery follows the first.
      await database.client`
        INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES (${`hosted-${team}`}, ${team}, 'managed')`;
      // oxlint-disable-next-line no-await-in-loop -- See above.
      await database.client`
        INSERT INTO "managedMailMessage" ("id", "mailboxId", "direction", "providerMessageId", "headers")
        VALUES (${team}, ${`hosted-${team}`}, 'inbound', 'shared', '[{"name":"to","source":"envelope","value":"a@one.example"}]'::jsonb)`;
      // oxlint-disable-next-line no-await-in-loop -- See above.
      await recordInboundOrganizationMailUsage({
        hasVerifiedReceiptTime: true,
        mailboxIds: [`hosted-${team}`],
        messageSizeBytes: 1000,
        providerMessageId: "shared",
        receivedAt: new Date(),
      });
    }
    const events = await database.client`
      SELECT "organizationId" FROM "organizationMailUsageEvent" ORDER BY 1`;
    expect(events).toMatchObject([
      { organizationId: "one" },
      { organizationId: "two" },
    ]);
  });

  test("the size of a mailbox follows every change to its mail", async () => {
    await store("one", 3);
    await store("two", 2);
    await expect(readStored()).resolves.toBe(5_000_000_000);
    await database.client`
      UPDATE "managedMailMessage" SET "rawSizeBytes" = 500000000 WHERE "id" = 'one-file-1'`;
    await database.client`
      UPDATE "managedMailMessage" SET "mailboxId" = 'two' WHERE "id" = 'one-file-2'`;
    await database.client`DELETE FROM "managedMailMessage" WHERE "id" = 'one-file-3'`;
    const rows = await database.client`
      SELECT "mailboxId", "bytes"::float8 FROM "mailboxStorage" ORDER BY 1`;
    expect(rows).toMatchObject([
      { bytes: 500_000_000, mailboxId: "one" },
      { bytes: 3_000_000_000, mailboxId: "two" },
    ]);
    await expect(
      database.client.begin(async (transaction) => {
        await transaction`DELETE FROM "managedMailMessage"`;
        throw new Error("rolled back");
      })
    ).rejects.toThrow("rolled back");
    await expect(readStored()).resolves.toBe(3_500_000_000);
    // Deleting a mailbox removes its mail and its counter together.
    await database.client.begin(async (transaction) => {
      await transaction`DELETE FROM "managedMailMessage" WHERE "mailboxId" = 'two'`;
      await transaction`DELETE FROM "mailbox" WHERE "id" = 'two'`;
    });
    await expect(readStored()).resolves.toBe(500_000_000);
  });

  test("small messages leave nothing to do", async () => {
    await database.client`
      INSERT INTO "mailbox" ("id", "organizationId", "provider") VALUES ('one', 'one', 'managed')`;
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "rawSizeBytes")
      SELECT 'small-' || file, 'one', 50000 FROM generate_series(1, 1000) file`;
    await expect(readDueDate("storage")).resolves.toBeNull();
  });

  test("a full bill refuses uploads at once while mail keeps arriving", async () => {
    await setPlan("payer", "active");
    await store("one", 30);
    await store("two", 19);
    await runDue(new Date());
    expect(fixture.send).not.toHaveBeenCalled();
    await expect(assertHostedStorageRoom("one")).resolves.toBeUndefined();

    await store("two", 2, "more");
    await expect(assertHostedStorageRoom("one")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await runDue(new Date());
    await store("two", 1, "again");
    await runDue(new Date());
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reason: "storage",
        stopsAt: "never",
        teamNames: ["one", "two"],
      })
    );
    await runDue(days(60));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await database.client`DELETE FROM "managedMailMessage" WHERE "mailboxId" = 'two'`;
    await expect(assertHostedStorageRoom("one")).resolves.toBeUndefined();
  });

  test("mail stops after 30 days at three times the storage, and returns with room", async () => {
    await setPlan("payer", "active");
    await store("one", 60);
    await runDue(new Date());
    await store("one", 91, "more");
    start = new Date();
    await runDue(start);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "storage", stopsAt: days(30) })
    );
    await runDue(days(23));
    await runDue(days(29));
    await expect(readStopped()).resolves.toStrictEqual([]);
    await runDue(days(30));
    await expect(readStopped()).resolves.toStrictEqual(["one", "two"]);
    expect(fixture.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "storage", stopsAt: null })
    );
    await takeRerouted();

    await database.client`DELETE FROM "managedMailMessage" WHERE "id" = 'one-file-1'`;
    await database.client`DELETE FROM "managedMailMessage" WHERE "id" = 'one-file-2'`;
    await runDue(new Date());
    await expect(readStopped()).resolves.toStrictEqual([]);
    await expect(takeRerouted()).resolves.toHaveLength(2);
    await expect(assertHostedStorageRoom("one")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  test("messages stored at the same time are all counted", async () => {
    await store("one", 1);
    await Promise.all(
      Array.from({ length: 20 }, async (_, index) => {
        await store("one", 1, `parallel-${index}`);
      })
    );
    await expect(readStored()).resolves.toBe(21_000_000_000);
  });
});

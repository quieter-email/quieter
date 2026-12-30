import {
  agentInbox,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  gmailCapturedMessage,
  gmailWatchState,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
  organizationMailUsageEvent,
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
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  dispatch: vi.fn<(input: { mailboxId: string }) => void>(),
  routes: new Set<string>(),
  send: vi.fn<
    (notice: { reason: string; stopsAt: unknown; teamNames: string[] }) => void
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
      QUIETER_DEPLOYMENT_ENV: "production" as const,
    },
  };
});
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Only the notice is used here.
vi.mock("@quieter/auth/email", () => ({
  sendInboundMailNotice: async (notice: {
    reason: string;
    stopsAt: unknown;
    teamNames: string[];
  }) => {
    await Promise.resolve();
    fixture.send(notice);
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stands in for the mail provider's routing rules.
vi.mock("../src/mail-domain/service", () => ({
  deleteMailDomainReceiptRule: async (domain: string) => {
    await Promise.resolve();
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
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  gmailCapturedMessage,
  gmailWatchState,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
  organizationMailUsageEvent,
  session,
  user,
];

let database: Awaited<ReturnType<typeof createTestPostgres>>;
const start = new Date("2026-06-01T12:00:00Z");
const days = (count: number) => new Date(start.getTime() + count * 86_400_000);
const run = async (now: Date, checkStorage = true) => {
  await enforceInboundMailLimits({ checkStorage, now });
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
const makePro = async (userId: string) => {
  await database.client`
    INSERT INTO "billingEntitlementOverride" ("id", "userId", "plan", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${userId}, 'pro', now())`;
};
const receive = async (team: string, dollars: number, at: Date) => {
  const id = crypto.randomUUID();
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
      createTableStatements(tables)
    );
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    fixture.send.mockReset();
    fixture.database.mockReturnValue(database.database);
    fixture.routes.clear();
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

  test("a bill over its storage counts mail from every team", async () => {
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
    expect(fixture.send).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "storage" })
    );
    await database.client`DELETE FROM "managedMailMessage" WHERE "mailboxId" = 'two'`;
    await run(days(1));
    const pauses = await database.client`SELECT * FROM "inboundMailPause"`;
    expect(pauses).toHaveLength(0);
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
    for (const owner of ["free", "lapsed"]) {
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
    ).toStrictEqual(["free:new", "lapsed:new", "lapsed:old"]);
  });
});

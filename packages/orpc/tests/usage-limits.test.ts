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
import { countImapDownload } from "../src/managed-mail/imap/downloads";
import { assertRoomForHeldSend } from "../src/scheduled-send/storage";
import {
  getBillingTotalsMigration,
  getMailStorageMigration,
} from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  dispatch: vi.fn<(input: { mailboxId: string }) => void>(),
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
${getBillingTotalsMigration()}
${getMailStorageMigration()}`
    );
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    fixture.database.mockReturnValue(database.database);
    const names = tables.map(
      (table) =>
        /"(?<name>\w+)"/u.exec(createTableStatements([table]))?.groups?.name
    );
    await database.client.unsafe(
      `TRUNCATE ${[...names, "mailboxStorage"].map((name) => `"${name}"`).join(", ")}`
    );
  });

  afterAll(async () => {
    await database.dispose();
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
    for (const mailboxId of ["free", "lapsed", "unconfirmed"]) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await pruneFreeGmailCopies(mailboxId, days(100));
    }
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

  test("mail app downloads share one limit per bill and have a daily one per mailbox", async () => {
    await addTeam("one", "payer");
    await addTeam("two", "payer");
    await addTeam("other", "someone");
    await makePro("payer");
    for (const [id, team] of [
      ["a", "one"],
      ["b", "two"],
      ["c", "other"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await addGmail(id, team);
    }
    const gigabyte = 1_000_000_000;

    await expect(countImapDownload("a", 2 * gigabyte)).resolves.toBeNull();
    await expect(countImapDownload("a", gigabyte)).resolves.toMatch("daily");
    // The bill also counts what went past the daily limit of one mailbox.
    await expect(countImapDownload("b", gigabyte)).resolves.toBeNull();
    await expect(countImapDownload("b", 200 * gigabyte)).resolves.toMatch(
      "account"
    );
    await expect(countImapDownload("a", 1)).resolves.toMatch("account");
    await expect(countImapDownload("c", 1)).resolves.toBeNull();
  });
});

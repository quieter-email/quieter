import {
  assertCanAddTeam,
  assertApiKeyCanBeActivated,
  assertCanFundTeam,
  assertPlanCapacity,
  consumeInvitationEmail,
  lockPlanCapacity,
  removeExcessApiKey,
} from "@quieter/billing/plan-capacity";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import type { DatabaseTransaction } from "@quieter/database/client";
import { refundRateLimit } from "@quieter/database/rate-limit";
import { sql } from "drizzle-orm";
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

import { withGmailMailboxCapacity } from "../src/mailbox/gmail-capacity";
import { planCapacitySchema } from "./plan-capacity-database";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The real driver is supplied after the disposable database starts.
vi.mock("@quieter/database/client", () => ({
  get db() {
    return fixture.database();
  },
}));

type Database = Awaited<ReturnType<typeof createTestPostgres>>;
let database: Database;

const addUser = async (id: string) => {
  await database.client`INSERT INTO "user" ("id") VALUES (${id})`;
};
const addTeam = async (id: string, payer: string | null, owner = payer) => {
  await database.client`
    INSERT INTO "organization" ("id", "billingOwnerUserId") VALUES (${id}, ${payer})`;
  if (owner !== null) {
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role")
      VALUES (${crypto.randomUUID()}, ${id}, ${owner}, 'owner')`;
  }
};
const makePro = async (userId: string) => {
  await database.client`
    INSERT INTO "billingEntitlementOverride" ("id", "userId", "plan", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${userId}, 'pro', now())`;
};
const addGmail = async (owner: string, team: string | null) => {
  const id = crypto.randomUUID();
  await database.client`
    INSERT INTO "mailbox" ("id", "provider", "organizationId", "ownerUserId")
    VALUES (${id}, 'gmail', ${team}, ${owner})`;
  return id;
};
const connectGmail = async (organizationId: string, userId: string) => {
  await withGmailMailboxCapacity(
    { mailboxId: null, organizationId, userId },
    // The same connection must insert, or parallel callers exhaust the pool.
    async (transaction) => {
      await transaction.execute(sql`
        INSERT INTO "mailbox" ("id", "provider", "organizationId", "ownerUserId")
        VALUES (${crypto.randomUUID()}, 'gmail', ${organizationId}, ${userId})`);
    }
  );
};
const countGmail = async () => {
  const [row] = await database.client<
    { count: number }[]
  >`SELECT count(*)::int AS "count" FROM "mailbox"`;
  return row?.count;
};
const transact = async <Result>(
  run: (transaction: DatabaseTransaction) => Promise<Result>
) => {
  const { db } = await import("@quieter/database/client");
  return await db.transaction(run);
};

const takeOver = async () => {
  await transact(async (transaction) => {
    await assertCanFundTeam(transaction, {
      organizationId: "large",
      userId: "payer",
    });
  });
};
const assertRoom = async (organizationId: string) => {
  await transact(async (transaction) => {
    const capacity = await lockPlanCapacity(transaction, organizationId);
    await assertPlanCapacity(transaction, capacity, "hostedMailboxes");
  });
};

describe.skipIf(!canRunTestPostgres())("limits per paying account", () => {
  beforeAll(async () => {
    database = await createTestPostgres("held_send_test", planCapacitySchema);
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  beforeEach(async () => {
    await database.client`
      TRUNCATE "agentCredential", "user", "organization", "member", "mailbox", "apikey",
        "rateLimitBucket", "billingEntitlementOverride", "agentInbox",
        "billingAccountSettings", "billingSubscription", "mailDomain"`;
    await addUser("payer");
    await addTeam("team-a", "payer");
    await addTeam("team-b", "payer");
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("shares Gmail slots between every team on one bill", async () => {
    await connectGmail("team-a", "payer");
    await connectGmail("team-a", "payer");
    await connectGmail("team-b", "payer");

    await expect(connectGmail("team-b", "payer")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(countGmail()).resolves.toBe(PLAN_LIMITS.free.gmailAccounts);
  });

  test("parallel connections to different teams cannot exceed the limit", async () => {
    const results = await Promise.allSettled(
      ["team-a", "team-b", "team-a", "team-b", "team-a", "team-b"].map(
        async (team) => {
          await connectGmail(team, "payer");
        }
      )
    );

    expect(
      results.filter((result) => result.status === "fulfilled")
    ).toHaveLength(PLAN_LIMITS.free.gmailAccounts);
    await expect(countGmail()).resolves.toBe(PLAN_LIMITS.free.gmailAccounts);
  });

  test("leaving a team does not free up its Gmail slots", async () => {
    for (let index = 0; index < PLAN_LIMITS.free.gmailAccounts; index += 1) {
      await addGmail("payer", null);
    }
    await expect(connectGmail("team-a", "payer")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // A guest cannot park detached accounts and continue on someone else's plan.
    await addUser("guest");
    await makePro("payer");
    await database.client`
      INSERT INTO "member" ("id", "organizationId", "userId", "role")
      VALUES ('guest', 'team-a', 'guest', 'member')`;
    for (let index = 0; index < PLAN_LIMITS.free.gmailAccounts; index += 1) {
      await addGmail("guest", null);
    }
    await expect(connectGmail("team-a", "guest")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  test("moving a mailbox within one bill works at the limit", async () => {
    const mailboxId = await addGmail("payer", "team-a");
    for (let index = 0; index < PLAN_LIMITS.free.gmailAccounts; index += 1) {
      await addGmail("payer", "team-a");
    }
    await expect(
      withGmailMailboxCapacity(
        { mailboxId, organizationId: "team-b", userId: "payer" },
        // oxlint-disable-next-line eslint/require-await -- Only the capacity decision matters here.
        async () => "moved"
      )
    ).resolves.toBe("moved");
  });

  test("a team without a payer cannot add anything", async () => {
    await addTeam("orphan", null, "payer");
    await expect(connectGmail("orphan", "payer")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      consumeInvitationEmail("orphan", database.database)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("counts teams that lost their payer against the owner", async () => {
    await expect(
      assertCanAddTeam("payer", database.database)
    ).resolves.toBeUndefined();
    await addTeam("orphan", null, "payer");
    await expect(
      assertCanAddTeam("payer", database.database)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("taking over billing must fit the new payer's plan", async () => {
    await addUser("other");
    await addTeam("large", "other");
    await makePro("other");
    for (let index = 0; index <= PLAN_LIMITS.free.gmailAccounts; index += 1) {
      await addGmail("other", "large");
    }
    await expect(takeOver()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await makePro("payer");
    await expect(takeOver()).resolves.toBeUndefined();

    for (let index = 0; index <= PLAN_LIMITS.pro.agentInboxes; index += 1) {
      const team = index === 0 ? "large" : "team-a";
      const owner = index === 0 ? "other" : "payer";
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "agentCredential" ("id", "memberId", "organizationId", "userId")
        SELECT ${crypto.randomUUID()}, "id", ${team}, ${owner} FROM "member"
        WHERE "organizationId" = ${team} AND "userId" = ${owner}`;
    }
    await expect(takeOver()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("free teams get no paid resources and paid teams pool them", async () => {
    await expect(assertRoom("team-a")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await makePro("payer");
    await database.client`
      INSERT INTO "mailbox" ("id", "provider", "organizationId")
      SELECT 'hosted-' || value, 'managed',
        case when value % 2 = 0 then 'team-a' else 'team-b' end
      FROM generate_series(1, ${PLAN_LIMITS.pro.hostedMailboxes - 1}) AS value`;
    await expect(assertRoom("team-a")).resolves.toBeUndefined();
    await database.client`
      INSERT INTO "mailbox" ("id", "provider", "organizationId")
      VALUES ('last', 'managed', 'team-b')`;
    await expect(assertRoom("team-a")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  test("removes an API key created past the limit", async () => {
    await makePro("payer");
    await database.client`
      INSERT INTO "apikey" ("id", "referenceId")
      SELECT 'key-' || value, 'team-a'
      FROM generate_series(1, ${PLAN_LIMITS.pro.apiKeys + 1}) AS value`;
    await expect(
      removeExcessApiKey({ id: "key-1", referenceId: "team-a" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      removeExcessApiKey({ id: "key-2", referenceId: "team-a" })
    ).resolves.toBeUndefined();
  });

  test("a full plan cannot turn a disabled or expired API key back on", async () => {
    await makePro("payer");
    await database.client`
      INSERT INTO "apikey" ("id", "referenceId")
      SELECT 'key-' || value, 'team-a'
      FROM generate_series(1, ${PLAN_LIMITS.pro.apiKeys}) AS value`;
    await database.client`
      INSERT INTO "apikey" ("id", "referenceId", "enabled", "expiresAt")
      VALUES ('disabled', 'team-b', false, null),
             ('expired', 'team-b', true, now() - interval '1 day')`;
    for (const id of ["disabled", "expired"]) {
      await expect(
        transact(async (tx) => {
          await assertApiKeyCanBeActivated(id, tx);
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(
      transact(async (tx) => {
        await assertApiKeyCanBeActivated("key-1", tx);
      })
    ).resolves.toBeUndefined();
  });

  test("invitation emails share one daily allowance and survive team deletion", async () => {
    const send = async (team: string) =>
      await consumeInvitationEmail(team, database.database);
    let key = "";
    for (
      let index = 0;
      index < PLAN_LIMITS.free.invitationEmailsPerDay;
      index += 1
    ) {
      key = await send(index % 2 === 0 ? "team-a" : "team-b");
    }
    await database.client`DELETE FROM "organization" WHERE "id" = 'team-a'`;
    const isRefused = async () => {
      await expect(send("team-b")).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
      });
    };
    await isRefused();
    // An email that never went out frees one place, also after a refusal.
    await refundRateLimit(key);
    await send("team-b");
    await isRefused();
  });
});

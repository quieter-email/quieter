import {
  gmailCredential,
  mailbox,
  mailboxDivisionGrant,
  mailboxGrant,
  managedMailMessage,
  member,
  organizationDivision,
  organizationDivisionMember,
  teamEnvironment,
} from "@quieter/database/schema";
import { getTableConfig } from "drizzle-orm/pg-core";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { getAuthorizedManagedMailbox } from "../src/mailbox/access";
import { listAccessibleUnreadInboxThreads } from "../src/mailbox/service";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

let postgres: Awaited<ReturnType<typeof createTestPostgres>>;
vi.mock(import("@quieter/database/client"), async (original) => ({
  ...(await original()),
  get db() {
    return postgres.database;
  },
}));

const fixtureTable = (table: PgTable) => {
  const { columns, name } = getTableConfig(table);
  const fields = columns.map(
    (column) => `"${column.name}" ${column.getSQLType()}`
  );
  return `create table "${name}" (${fields.join(", ")});`;
};

const mailboxIds = [
  "owned",
  "private-other",
  "private-division",
  "granted",
  "everyone",
  "division",
  "ungranted",
  "other-team",
  "other-gmail",
];

describe.skipIf(!canRunTestPostgres())("unread inbox access", () => {
  beforeAll(async () => {
    postgres = await createTestPostgres(
      "quieter_mail_api_fixture",
      `
      create type mailbox_everyone_role as enum ('reader', 'responder');
      ${[
        gmailCredential,
        mailbox,
        mailboxDivisionGrant,
        mailboxGrant,
        managedMailMessage,
        member,
        organizationDivision,
        organizationDivisionMember,
        teamEnvironment,
      ]
        .map(fixtureTable)
        .join("\n")}
      insert into member (id, "userId", "organizationId") values
        ('member', 'user', 'team'), ('stranger', 'stranger', 'other');
      insert into "organizationDivision" (id, "organizationId") values
        ('sales', 'team'), ('support', 'team');
      insert into "organizationDivisionMember" (id, "divisionId", "memberId") values
        ('sales-member', 'sales', 'member');
      insert into mailbox (id, provider, "organizationId", "managedOwnerUserId", "everyoneRole", "ownerUserId") values
        ('owned', 'managed', 'team', 'user', null, null),
        ('private-other', 'managed', 'team', 'stranger', 'reader', null),
        ('private-division', 'managed', 'team', 'stranger', null, null),
        ('granted', 'managed', 'team', null, null, null),
        ('everyone', 'managed', 'team', null, 'reader', null),
        ('division', 'managed', 'team', null, null, null),
        ('ungranted', 'managed', 'team', null, null, null),
        ('other-team', 'managed', 'other', null, 'reader', null),
        ('other-gmail', 'gmail', 'team', null, null, 'stranger');
      insert into "mailboxGrant" (id, "mailboxId", "memberId", "userId", role) values
        ('grant', 'granted', 'member', 'user', 'reader');
      insert into "mailboxDivisionGrant" (id, "mailboxId", "divisionId", role) values
        ('a', 'division', 'sales', 'reader'),
        ('b', 'private-division', 'sales', 'reader'),
        ('c', 'ungranted', 'support', 'reader');
      insert into "managedMailMessage" (id, "mailboxId", "threadId", direction, "isRead", "mailboxState") values
        ('1', 'owned', 'long', 'inbound', false, 'active'),
        ('2', 'owned', 'long', 'inbound', false, 'active'),
        ('3', 'owned', 'long', 'inbound', false, 'active'),
        ('4', 'owned', 'short', 'inbound', false, 'active'),
        ('5', 'owned', 'read', 'inbound', true, 'active'),
        ('6', 'owned', 'done', 'inbound', false, 'done'),
        ('7', 'owned', 'sent', 'outbound', false, 'active'),
        ('8', 'ungranted', 'secret', 'inbound', false, 'active');
      insert into "managedMailMessage" (id, "mailboxId", "threadId", direction, "isRead", "mailboxState")
        select 'many-' || n, 'everyone', 'thread-' || n, 'inbound', false, 'active' from generate_series(1, 130) n;
    `
    );
  }, 30_000);

  afterAll(async () => {
    await postgres?.dispose();
  });

  test("returns exactly the mailboxes the single-mailbox check allows", async () => {
    const checks = await Promise.allSettled(
      mailboxIds.map(
        async (mailboxId) =>
          await getAuthorizedManagedMailbox({ mailboxId, userId: "user" })
      )
    );
    const allowed = checks.flatMap((check) =>
      check.status === "fulfilled" ? [check.value.id] : []
    );
    const results = await listAccessibleUnreadInboxThreads({
      mailboxIds,
      userId: "user",
    });
    expect(results.map(({ mailboxId }) => mailboxId).toSorted()).toStrictEqual(
      allowed.toSorted()
    );
    expect(allowed.toSorted()).toStrictEqual([
      "division",
      "everyone",
      "granted",
      "owned",
    ]);
  });

  test("counts conversations once and flags mailboxes past the limit", async () => {
    const results = await listAccessibleUnreadInboxThreads({
      mailboxIds: ["owned", "everyone"],
      userId: "user",
    });
    const unread = new Map(
      results.map((result) => [result.mailboxId, result.unread])
    );
    expect(unread.get("owned")?.ids.toSorted()).toStrictEqual([
      "long",
      "short",
    ]);
    expect(unread.get("owned")?.more).toBeFalsy();
    expect(unread.get("everyone")?.ids).toHaveLength(100);
    expect(unread.get("everyone")?.more).toBeTruthy();
  });
});

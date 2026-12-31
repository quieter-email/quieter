import { readFile } from "node:fs/promises";

import { lockPlanCapacity } from "@quieter/billing/plan-capacity";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  billingAccountSettings,
  billingEntitlementOverride,
  billingSubscription,
  mailbox,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxDivisionGrant,
  mailboxGrant,
  mailDomain,
  mailMessageImportance,
  mailObjectCleanup,
  mailPlacementOperation,
  mailSnooze,
  managedImapEntry,
  managedMailMessage,
  member,
  organization,
  organizationDivision,
  organizationDivisionMember,
  organizationMailSendIdempotency,
  teamEnvironment,
  user,
} from "@quieter/database/schema";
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

import { applyManagedBulkMailBatch } from "../src/mail/bulk-job-provider-managed";
import { mailInputSchemas } from "../src/mail/inputs";
import { deleteManagedMailbox } from "../src/mailbox/deletion";
import {
  expungeImapMessages,
  storeImapFlags,
} from "../src/managed-mail/imap/mutations";
import { deleteExpiredDiscardedMail } from "../src/managed-mail/messages/retention";
import { deleteManagedMail } from "../src/managed-mail/messages/service";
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
}));

const tables = [
  billingAccountSettings,
  billingEntitlementOverride,
  billingSubscription,
  mailbox,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxDivisionGrant,
  mailboxGrant,
  mailDomain,
  mailMessageImportance,
  mailObjectCleanup,
  mailPlacementOperation,
  mailSnooze,
  managedImapEntry,
  managedMailMessage,
  member,
  organization,
  organizationDivision,
  organizationDivisionMember,
  organizationMailSendIdempotency,
  teamEnvironment,
  user,
];
let database: Awaited<ReturnType<typeof createTestPostgres>>;

const addMessage = async (
  id: string,
  state: "active" | "spam" | "trash",
  { file = id, mailboxId = "box" }: { file?: string; mailboxId?: string } = {}
) => {
  await database.client`
    INSERT INTO "managedMailMessage" ("id", "mailboxId", "threadId", "mailboxState", "direction", "isRead", "rawObjectProvider", "rawObjectBucket", "rawObjectKey", "s3Bucket", "s3Key", "createdAt", "updatedAt")
    VALUES (${id}, ${mailboxId}, 'thread', ${state}, 'inbound', true, 'r2', 'mail', ${file}, '', '', now(), now())`;
};
const age = async (ids: string[], days: number) => {
  await database.client`
    UPDATE "managedMailMessage" SET "discardedAt" = "discardedAt" - make_interval(days => ${days})
    WHERE "id" = ANY(${ids})`;
};
const remaining = async () => {
  const rows = await database.client<{ id: string }[]>`
    SELECT "id" FROM "managedMailMessage" ORDER BY "id"`;
  return rows.map(({ id }) => id);
};
const releasedFiles = async () => {
  const rows = await database.client<{ key: string }[]>`
    SELECT "key" FROM "mailObjectCleanup" ORDER BY "key"`;
  return rows.map(({ key }) => key);
};
const remove = async (messageIds: string[], userId = "manager") =>
  await deleteManagedMail({
    mailboxId: "box",
    targets: [{ messageIds, threadId: "thread" }],
    userId,
  });

const bulkRemove = async (ids: string[], userId: string) =>
  await applyManagedBulkMailBatch({
    action: { kind: "delete-permanently" },
    beforeWrite: async () => {
      await Promise.resolve();
    },
    context: {
      emailAddress: "box@example.com",
      mailboxId: "box",
      provider: "managed",
      userId,
    },
    cutoffAt: new Date(Date.now() + 60_000),
    leaseUntil: new Date(Date.now() + 60_000),
    scope: { excludedMessageIds: [], folder: "trash", query: "" },
    targets: ids.map((id) => ({ id, threadId: "thread" })),
  });

const markAndExpunge = async (canDeletePermanently: boolean) => {
  const actor = {
    canDeletePermanently,
    canWrite: true,
    mailboxId: "box",
    userId: "manager",
  };
  const authorize = async () => await Promise.resolve(actor);
  await storeImapFlags(
    actor,
    { flags: ["\\Deleted"], folder: "Trash", mode: "add", uids: [1] },
    authorize
  );
  return await expungeImapMessages(actor, { folder: "Trash" }, authorize);
};

describe.skipIf(!canRunTestPostgres())("permanent mail deletion", () => {
  beforeAll(async () => {
    const discardedAt = await readFile(
      new URL(
        "../../database/drizzle/20261231000445_blushing_firebird/migration.sql",
        import.meta.url
      ),
      "utf8"
    );
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "mailObjectCleanup" ("provider", "bucket", "key");
      CREATE FUNCTION prepare_managed_imap_mailbox(text) RETURNS void LANGUAGE sql AS '';
      CREATE FUNCTION enqueue_mail_dispatch_event(jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT true';
      ALTER TABLE "managedMailMessage" DROP COLUMN "discardedAt";
      ${discardedAt}`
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
    await database.client`
      INSERT INTO "organization" ("id", "name", "billingOwnerUserId") VALUES ('team', 'team', 'manager')`;
    for (const mailboxId of ["box", "other"]) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "mailbox" ("id", "organizationId", "provider", "contentRevision", "emailAddress") VALUES (${mailboxId}, 'team', 'managed', 1, ${`${mailboxId}@example.com`})`;
    }
    for (const role of ["manager", "responder"]) {
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "user" ("id", "email") VALUES (${role}, ${`${role}@example.com`})`;
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "member" ("id", "organizationId", "userId", "role") VALUES (${role}, 'team', ${role}, 'member')`;
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "mailboxGrant" ("id", "mailboxId", "memberId", "userId", "role") VALUES (${role}, 'box', ${role}, ${role}, ${role})`;
    }
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("deletes only mail in Trash or Spam and reports the rest", async () => {
    await addMessage("active", "active");
    await addMessage("spam", "spam");
    await addMessage("trash", "trash");
    const result = await remove(["active", "spam", "trash"]);
    expect(result.targets).toMatchObject([
      { appliedMessageIds: ["spam", "trash"], status: "failed" },
    ]);
    await expect(remaining()).resolves.toStrictEqual(["active"]);
    await expect(releasedFiles()).resolves.toStrictEqual(["spam", "trash"]);
  });

  test("repeating a request changes nothing and still succeeds", async () => {
    await addMessage("trash", "trash");
    await remove(["trash"]);
    const repeated = await remove(["trash"]);
    expect(repeated).toMatchObject({
      revision: null,
      targets: [{ appliedMessageIds: ["trash"], status: "applied" }],
    });
  });

  test("a conversation in Trash keeps its messages elsewhere", async () => {
    await addMessage("active", "active");
    await addMessage("trash", "trash");
    const input = {
      command: { kind: "delete-permanently" },
      mailboxId: "box",
      targets: [
        { conversationFolder: "trash", messageIds: [], threadId: "thread" },
      ],
    };
    // A retry without a request identity could delete mail that moved to Trash
    // after the first attempt.
    expect(mailInputSchemas.applyChanges.safeParse(input).success).toBeFalsy();
    const { targets } = mailInputSchemas.applyChanges.parse({
      ...input,
      requestId: crypto.randomUUID(),
    });
    const removeConversation = async () =>
      await deleteManagedMail({ mailboxId: "box", targets, userId: "manager" });
    await expect(removeConversation()).resolves.toMatchObject({
      targets: [{ appliedMessageIds: ["trash"], status: "applied" }],
    });
    await expect(remaining()).resolves.toStrictEqual(["active"]);
    // The conversation is no longer in Trash, so nothing was deleted this time.
    await expect(removeConversation()).resolves.toMatchObject({
      targets: [{ appliedMessageIds: [], status: "failed" }],
    });
  });

  test("a payer can delete their default mailbox while the team adds another", async () => {
    await database.client`
      UPDATE "user" SET "defaultMailboxId" = 'box' WHERE "id" = 'manager'`;
    await database.client`
      UPDATE "member" SET "role" = 'owner' WHERE "id" = 'manager'`;
    const { db } = await import("@quieter/database/client");
    const { deletion } = await db.transaction(async (transaction) => {
      await lockPlanCapacity(transaction, "team");
      const started = deleteManagedMailbox({
        mailboxId: "box",
        userId: "manager",
      });
      await vi.waitFor(async () => {
        const waiting = await transaction.execute(
          sql`SELECT 1 FROM pg_locks WHERE NOT granted`
        );
        expect(waiting).toHaveLength(1);
      });
      await lockOrganizationMailboxAccess(transaction, "team");
      return { deletion: started };
    });
    await expect(deletion).resolves.toMatchObject({ deleted: true });
  });

  test("a sent message stays until its send is fully recorded", async () => {
    await addMessage("sent", "trash");
    await database.client`
      INSERT INTO "organizationMailSendIdempotency" ("id", "status") VALUES ('sent', 'accepted')`;
    await expect(remove(["sent"])).resolves.toMatchObject({
      targets: [{ appliedMessageIds: [], status: "failed" }],
    });
    await expect(bulkRemove(["sent"], "manager")).resolves.toMatchObject({
      changed: 0,
      skipped: 1,
    });
    await expect(remaining()).resolves.toStrictEqual(["sent"]);
    await database.client`
      UPDATE "organizationMailSendIdempotency" SET "status" = 'sent'`;
    await expect(bulkRemove(["sent"], "manager")).resolves.toMatchObject({
      changed: 1,
    });
    await expect(remaining()).resolves.toStrictEqual([]);
  });

  test("a file on its way to another mailbox keeps its removal date", async () => {
    await addMessage("shared", "trash");
    await addMessage("alone", "trash");
    const later = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
    await database.client`
      INSERT INTO "mailObjectCleanup" ("id", "provider", "bucket", "key", "createdAt", "notBefore")
      VALUES ('upload', 'r2', 'mail', 'shared', now(), ${later})`;
    await remove(["shared", "alone"]);
    const rows = await database.client<{ early: boolean; key: string }[]>`
      SELECT "key", "notBefore" < ${later}::timestamp - interval '1 minute' AS "early"
      FROM "mailObjectCleanup"
      WHERE "notBefore" > now() + interval '23 hours' ORDER BY "key"`;
    expect(rows).toMatchObject([
      { early: true, key: "alone" },
      { early: false, key: "shared" },
    ]);
  });

  test("a bulk deletion stops when its owner no longer manages the mailbox", async () => {
    await addMessage("trash", "trash");
    await expect(bulkRemove(["trash"], "responder")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(remaining()).resolves.toStrictEqual(["trash"]);
  });

  test("mail leaves Trash and Spam for good after 30 days", async () => {
    await addMessage("old spam", "spam");
    await addMessage("old trash", "trash", { mailboxId: "other" });
    await addMessage("recent", "trash");
    await age(["old spam", "old trash"], 30);
    await age(["recent"], 29);
    await expect(deleteExpiredDiscardedMail(null)).resolves.toBeNull();
    await expect(remaining()).resolves.toStrictEqual(["recent"]);
    await expect(releasedFiles()).resolves.toStrictEqual([
      "old spam",
      "old trash",
    ]);
  });

  test("the 30 days start again after a message was restored", async () => {
    await addMessage("kept", "trash");
    await addMessage("returned", "trash");
    await age(["kept", "returned"], 40);
    await database.client`
      UPDATE "managedMailMessage" SET "mailboxState" = 'active'`;
    await database.client`
      UPDATE "managedMailMessage" SET "mailboxState" = 'trash' WHERE "id" = 'returned'`;
    await deleteExpiredDiscardedMail(null);
    await expect(remaining()).resolves.toStrictEqual(["kept", "returned"]);
  });

  test("a mailbox that fails does not hold up expired mail elsewhere", async () => {
    // Without its mailbox, recording the deletion fails.
    await database.client`
      INSERT INTO "managedMailMessage" ("id", "mailboxId", "threadId", "mailboxState", "direction", "createdAt", "updatedAt")
      SELECT 'broken-' || lpad(n::text, 3, '0'), 'missing', 'thread', 'trash', 'inbound', now(), now()
      FROM generate_series(1, 100) AS n`;
    await database.client`
      UPDATE "managedMailMessage" SET "discardedAt" = "discardedAt" - interval '50 days'`;
    await addMessage("due", "trash");
    await age(["due"], 40);
    const cursor = await deleteExpiredDiscardedMail(null);
    expect(cursor).not.toBeNull();
    await expect(deleteExpiredDiscardedMail(cursor)).resolves.toBeNull();
    const left = await remaining();
    expect(left).toHaveLength(100);
    expect(left).not.toContain("due");
  });

  test("never reaches another mailbox", async () => {
    await addMessage("foreign", "trash", { mailboxId: "other" });
    await remove(["foreign"]);
    await expect(remaining()).resolves.toStrictEqual(["foreign"]);
    await expect(releasedFiles()).resolves.toStrictEqual([]);
  });

  test("refuses people who do not manage the mailbox", async () => {
    await addMessage("trash", "trash");
    await expect(remove(["trash"], "responder")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(remaining()).resolves.toStrictEqual(["trash"]);
  });

  test("a mail app deletes marked mail in Trash for managers only", async () => {
    await addMessage("marked", "trash");
    await addMessage("unmarked", "trash");
    await database.client`
      INSERT INTO "managedImapEntry" ("mailboxId", "messageId", "folder", "uid", "answered", "deleted", "flagged")
      VALUES ('box', 'marked', 'Trash', 1, false, false, false), ('box', 'unmarked', 'Trash', 2, false, false, false)`;
    await expect(markAndExpunge(false)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(remaining()).resolves.toStrictEqual(["marked", "unmarked"]);
    await database.client`
      UPDATE "managedImapEntry" SET "deleted" = true WHERE "uid" = 1`;
    const responder = {
      canDeletePermanently: false,
      canWrite: true,
      mailboxId: "box",
      userId: "responder",
    };
    await storeImapFlags(
      responder,
      { flags: ["\\Seen"], folder: "Trash", mode: "set", uids: [1] },
      async () => await Promise.resolve(responder)
    );
    const [entry] = await database.client`
      SELECT "deleted" FROM "managedImapEntry" WHERE "uid" = 1`;
    expect(entry).toMatchObject({ deleted: true });
    await expect(markAndExpunge(true)).resolves.toStrictEqual({ uids: [1] });
    await expect(remaining()).resolves.toStrictEqual(["unmarked"]);
  });
});

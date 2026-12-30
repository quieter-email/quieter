import {
  billingEntitlementOverride,
  billingSubscription,
  mailbox,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxDivisionGrant,
  mailboxGrant,
  mailMessageImportance,
  mailObjectCleanup,
  managedImapEntry,
  managedMailMessage,
  member,
  organization,
  organizationDivision,
  organizationDivisionMember,
  teamEnvironment,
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

import { mailInputSchemas } from "../src/mail/inputs";
import {
  expungeImapMessages,
  storeImapFlags,
} from "../src/managed-mail/imap/mutations";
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
  billingEntitlementOverride,
  billingSubscription,
  mailbox,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxDivisionGrant,
  mailboxGrant,
  mailMessageImportance,
  mailObjectCleanup,
  managedImapEntry,
  managedMailMessage,
  member,
  organization,
  organizationDivision,
  organizationDivisionMember,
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
    INSERT INTO "managedMailMessage" ("id", "mailboxId", "threadId", "mailboxState", "direction", "isRead", "rawObjectProvider", "rawObjectBucket", "rawObjectKey", "s3Bucket", "s3Key")
    VALUES (${id}, ${mailboxId}, 'thread', ${state}, 'inbound', true, 'r2', 'mail', ${file}, '', '')`;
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
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements(tables)}
      CREATE UNIQUE INDEX ON "mailObjectCleanup" ("provider", "bucket", "key");
      CREATE FUNCTION prepare_managed_imap_mailbox(text) RETURNS void LANGUAGE sql AS '';
      CREATE FUNCTION enqueue_mail_dispatch_event(jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT true';`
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
        INSERT INTO "mailbox" ("id", "organizationId", "provider", "contentRevision") VALUES (${mailboxId}, 'team', 'managed', 1)`;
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
    const { targets } = mailInputSchemas.applyChanges.parse({
      command: { kind: "delete-permanently" },
      mailboxId: "box",
      targets: [
        { conversationFolder: "trash", messageIds: [], threadId: "thread" },
      ],
    });
    const result = await deleteManagedMail({
      mailboxId: "box",
      targets,
      userId: "manager",
    });
    expect(result.targets).toMatchObject([
      { appliedMessageIds: ["trash"], status: "applied" },
    ]);
    await expect(remaining()).resolves.toStrictEqual(["active"]);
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
    await expect(markAndExpunge(true)).resolves.toStrictEqual({ uids: [1] });
    await expect(remaining()).resolves.toStrictEqual(["unmarked"]);
  });
});

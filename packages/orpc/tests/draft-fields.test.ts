import { gmailComposeOperation } from "@quieter/database/schema";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { saveDraftMetadata } from "../src/reminders/draft-state";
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
vi.mock(import("../src/gmail-mailbox-access"), () => ({
  decryptSecret: (value: string) => value,
  encryptSecret: (value: string) => value,
}));

const save = async (draftId: string, userId = "user") => {
  await saveDraftMetadata({
    draftId,
    mailboxId: "box",
    messageId: "revision",
    snippetSource: { bodyHtml: "<p>field</p>", bodyText: "field" },
    userId,
  });
};

describe.skipIf(!canRunTestPostgres())("stored draft fields", () => {
  let database: Awaited<ReturnType<typeof createTestPostgres>>;

  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements([gmailComposeOperation])}
      CREATE UNIQUE INDEX ON "gmailComposeOperation" ("mailboxId", "operationKey");
      ALTER TABLE "gmailComposeOperation" ALTER COLUMN "response" SET STORAGE EXTERNAL;`
    );
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  afterAll(async () => {
    await database.dispose();
  });

  test("only the oldest drafts over the limit lose their fields", async () => {
    await save("old");
    await save("middle");
    await save("other", "colleague");
    // Two of these fit within the limit, three do not.
    await database.client`
      UPDATE "gmailComposeOperation"
      SET "response" = jsonb_build_object('sealedSnippetSource', repeat('x', 45000000)),
        "updatedAt" = "updatedAt" - CASE WHEN "draftId" = 'old' THEN interval '2 days' ELSE interval '1 day' END`;
    const kept = async () => {
      const rows = await database.client<{ draftId: string }[]>`
        SELECT "draftId" FROM "gmailComposeOperation"
        WHERE "response" IS NOT NULL ORDER BY "draftId"`;
      return rows.map(({ draftId }) => draftId);
    };
    await save("recent");
    await expect(kept()).resolves.toStrictEqual([
      "middle",
      "old",
      "other",
      "recent",
    ]);
    await database.client`
      UPDATE "gmailComposeOperation"
      SET "response" = jsonb_build_object('sealedSnippetSource', repeat('x', 45000000))
      WHERE "draftId" = 'recent'`;
    await save("newest");
    await expect(kept()).resolves.toStrictEqual([
      "middle",
      "newest",
      "other",
      "recent",
    ]);
  });
});

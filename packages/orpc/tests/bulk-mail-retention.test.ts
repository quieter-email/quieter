import {
  bulkMailBatch,
  bulkMailJob,
  mailboxChangeHead,
} from "@quieter/database/schema";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import {
  listDueBulkMailboxes,
  runBulkMailJobPage,
} from "../src/mail/bulk-job-worker";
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

describe.skipIf(!canRunTestPostgres())("bulk mail retention", () => {
  let database: Awaited<ReturnType<typeof createTestPostgres>>;

  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      createTableStatements([bulkMailBatch, bulkMailJob, mailboxChangeHead])
    );
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  afterAll(async () => {
    await database.dispose();
  });

  test("only jobs left alone for a month lose their message list", async () => {
    const jobs = [
      { days: 31, id: "old-ready", status: "ready" },
      { days: 31, id: "old-paused", status: "paused" },
      { days: 31, id: "old-completed", status: "completed" },
      { days: 31, id: "old-queued", status: "queued" },
      { days: 29, id: "new-ready", status: "ready" },
    ];
    for (const { days, id, status } of jobs) {
      const at = new Date(Date.now() - days * 86_400_000).toISOString();
      const nextRunAt = new Date(Date.now() + 86_400_000).toISOString();
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "bulkMailJob" ("id", "mailboxId", "userId", "status", "batchCount", "inFlight", "updatedAt", "nextRunAt")
        VALUES (${id}, 'inbox', 'owner', ${status}, 1, false, ${at}, ${nextRunAt})`;
      // oxlint-disable-next-line no-await-in-loop -- The fixture has two connections.
      await database.client`
        INSERT INTO "bulkMailBatch" ("jobId", "sequence", "targets") VALUES (${id}, 0, '{}')`;
    }
    await expect(listDueBulkMailboxes()).resolves.toStrictEqual(["inbox"]);
    for (let run = 0; run < 5; run += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Each run cleans up one job.
      await runBulkMailJobPage({
        mailboxId: "inbox",
        runGmail: async (_context, execute) => await execute(),
      });
    }
    await expect(listDueBulkMailboxes()).resolves.toStrictEqual([]);
    const kept = await database.client`
      SELECT "jobId" FROM "bulkMailBatch" ORDER BY "jobId"`;
    expect(kept).toMatchObject([
      { jobId: "new-ready" },
      { jobId: "old-queued" },
    ]);
    const stopped = await database.client`
      SELECT "id" FROM "bulkMailJob" WHERE "status" = 'stopped' ORDER BY "id"`;
    expect(stopped).toMatchObject([{ id: "old-paused" }, { id: "old-ready" }]);
  });
});

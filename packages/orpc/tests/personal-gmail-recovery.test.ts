import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
  mailbox,
  mailCommandReceipt,
  mailPlacementOperation,
  mailSnooze,
  mailSnoozeOperation,
  personalGmailAdmission,
  personalGmailOwnership,
  personalGmailReconciliation,
} from "@quieter/database/schema";
import { configureServerEnv } from "@quieter/env/server";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { cleanupMailCommandReceipts } from "../src/mail-command-retention";
import { executeMailCommandWithReceipt } from "../src/mail/command-receipt";
import { hashMailPlacementRequest } from "../src/mail/placement";
import { supersedeLockedMailPlacement } from "../src/mail/placement-supersession";
import {
  commandReceiptDigest,
  commandReceiptKey,
  placementReceiptDigest,
  readPersonalGmailBlockers,
} from "../src/personal-gmail/blockers";
import {
  parseReceiptReference,
  parseRetirableReceiptBatch,
  recordCommandReconciliation,
  recordPlacementReconciliation,
  retireUnknownReceipts,
  validateRecoveryArguments,
} from "../src/personal-gmail/recovery-operations";
import { confirmObservedPlacement } from "../src/snooze/service";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

let postgres: Awaited<ReturnType<typeof createTestPostgres>>;
vi.mock(import("@quieter/database/client"), async (original) => ({
  ...(await original()),
  get db() {
    return postgres.database;
  },
}));

const digest = "a".repeat(64);
const key = "b".repeat(64);
const id = "bb40e279-7a3a-41f0-bfcb-eba2d63062cc";
const placement = `placement/${id}/${digest}`;
const command = `command/${key}/${digest}`;

describe("recovery arguments", () => {
  const args = { confirmed: "true", epoch: 5, version: "5" };

  test.each([
    ["record-outcome", "applied"],
    ["record-outcome", "not-applied"],
    ["retire-unknown", "unknown"],
  ])(
    "requires the current epoch and confirmation for %s with %s",
    (operation, outcome) => {
      const valid = { ...args, operation, outcome };
      expect(validateRecoveryArguments(valid)).toMatchObject({ operation });
      expect(
        validateRecoveryArguments({ ...valid, version: "4" })
      ).toHaveProperty("reason");
      for (const confirmed of [undefined, "false", ""]) {
        expect(
          validateRecoveryArguments({ ...valid, confirmed })
        ).toHaveProperty("reason");
      }
    }
  );

  test.each([
    ["record-outcome", "unknown"],
    ["retire-unknown", "applied"],
    ["retire-unknown", "not-applied"],
  ])("rejects %s with %s", (operation, outcome) => {
    expect(
      validateRecoveryArguments({ ...args, operation, outcome })
    ).toHaveProperty("reason");
  });
});

describe("receipt references", () => {
  test.each(["action", "compose"])("parses a verified %s reference", (kind) => {
    expect(parseReceiptReference(`${kind}/${id}/123`)).toStrictEqual({
      id,
      kind,
      revision: 123,
    });
  });

  test("sorts by kind and identity and trims each reference", () => {
    const earlier = "0".repeat(64);
    const later = "cc40e279-7a3a-41f0-bfcb-eba2d63062cc";
    expect(
      parseRetirableReceiptBatch(
        ` placement/${later}/${digest}, ${command}, ${placement} ,command/${earlier}/${key} `
      )
    ).toStrictEqual([
      { expectedDigest: key, key: earlier, kind: "command" },
      { expectedDigest: digest, key, kind: "command" },
      { expectedDigest: digest, id, kind: "placement" },
      { expectedDigest: digest, id: later, kind: "placement" },
    ]);
  });

  test("accepts 1 through 25 receipts and rejects a 26th", () => {
    const batch = Array.from(
      { length: 26 },
      () => `placement/${randomUUID()}/${digest}`
    );
    for (let count = 1; count <= 25; count += 1) {
      expect(
        parseRetirableReceiptBatch(batch.slice(0, count).join(","))
      ).toHaveLength(count);
    }
    expect(() => parseRetirableReceiptBatch(batch.join(","))).toThrow(Error);
  });

  test.each([
    undefined,
    "",
    " ",
    "command",
    "other/1/2",
    `placement/bad/${digest}`,
    `placement/${id}/bad`,
    `command/${id}/${digest}`,
    `command/${key}/${"g".repeat(64)}`,
    `${command}/extra`,
    `action/${id}/0`,
    `compose/${id}/1.5`,
  ])("rejects malformed reference %s", (raw) => {
    expect(() => parseReceiptReference(raw)).toThrow(Error);
    expect(() => parseRetirableReceiptBatch(raw)).toThrow(Error);
  });

  test.each([
    `action/${id}/123`,
    `${command},compose/${id}/123`,
    `,${command}`,
    `${command},`,
    `${placement}, ,${command}`,
    `${placement},${placement}`,
    `${placement},placement/${id}/${key}`,
    `${command},command/${key}/${key}`,
  ])("rejects ineligible, empty or duplicate batch entries in %s", (raw) => {
    expect(() => parseRetirableReceiptBatch(raw)).toThrow(Error);
  });
});

const fixtureSchema = `
  CREATE TABLE "user" (id text PRIMARY KEY);
  CREATE TABLE mailbox (id text PRIMARY KEY, provider text DEFAULT 'gmail', "contentRevision" bigint DEFAULT 0, "updatedAt" timestamptz DEFAULT now());
  CREATE TABLE "gmailCredential" ("mailboxId" text PRIMARY KEY);
  CREATE TABLE "managedMailMessage" ("mailboxState" text CONSTRAINT managed_mail_message_mailbox_state_check CHECK (true));
  INSERT INTO "user" VALUES ('actor');
  INSERT INTO mailbox (id) VALUES ('inbox'), ('other');
  INSERT INTO "gmailCredential" VALUES ('inbox');
  CREATE TABLE "mailboxAgentRun" (id text, "mailboxId" text, status text);
  CREATE TABLE "mailboxAgentEffect" (id text, "mailboxId" text, "runId" text, status text, "updatedAt" timestamp);
  CREATE TABLE "mailboxQuickAction" (id text, "mailboxId" text, "titleLeaseUntil" timestamp);
  CREATE TABLE "aiCreditReservation" ("groupId" text, status text);
  CREATE TABLE "gmailAutoLabelEvent" (id text, "mailboxId" text);
  CREATE TABLE "mailboxVerificationCode" (id text, "mailboxId" text, "leaseUntil" timestamp);
  CREATE TABLE "mailboxAgentRevision" (id text, "mailboxId" text);
  CREATE TABLE "mailImportanceAttempt" (id text, "mailboxId" text);
  CREATE TABLE "mailReminderSuggestion" (id text, "mailboxId" text, "leaseUntil" timestamp);
  CREATE TABLE "userAiContextEvent" ("mergedAt" timestamp, "skippedAt" timestamp, "processingAt" timestamp, id text, "mailboxId" text);
  CREATE TABLE chat (id text, "mailboxId" text);
  CREATE TABLE "chatMessage" (id text, "chatId" text);
  CREATE TABLE "bulkMailJob" ("mailboxId" text, status text, "inFlight" boolean);
  CREATE TABLE "gmailComposeOperation" (id text, "mailboxId" text, "operationKey" text, status text, "updatedAt" timestamp, kind text, "followUpReminder" jsonb);
  CREATE TABLE "gmailMessageWork" ("mailboxId" text, "leaseUntil" timestamp);
  CREATE TABLE "gmailWatchState" ("mailboxId" text, "processingLeaseExpiresAt" timestamp);
  CREATE TABLE "gmailCaptureState" ("mailboxId" text, "leaseExpiresAt" timestamp);
  CREATE TABLE "mailMessageImportance" ("mailboxId" text, "leaseExpiresAt" timestamp);
  CREATE TABLE "semanticIndexRequest" ("mailboxId" text, "leaseExpiresAt" timestamp);
  CREATE TABLE "dailyBriefSettings" ("mailboxId" text, "leaseExpiresAt" timestamp);
  CREATE TABLE "aiMemoryMailboxState" ("mailboxId" text, status text, "processingAt" timestamp);
  CREATE TABLE "mailReminder" (id text, "mailboxId" text, status text, "firedAt" timestamp, "scheduleVersion" integer);
  CREATE TABLE "mailReminderJob" (id text, "reminderId" text, "completedAt" timestamp, "leaseUntil" timestamp, "scheduleVersion" integer);
  CREATE TABLE "scheduledMailSend" ("mailboxId" text, status text);
`;

const mailboxId = "inbox";
const actorUserId = "actor";
const workflowRunId = "421";
const recent = new Date(Date.now() - 59 * 60_000);
const stale = new Date(Date.now() - 61 * 60_000);
const input = {
  command: { kind: "set-read", read: true } as const,
  mailboxId,
  targets: [{ messageIds: ["message"], threadId: "thread" }],
};

const seedPlacement = async (
  status: "pending" | "submitting" | "uncertain",
  updatedAt = stale,
  options: Partial<
    Pick<
      typeof mailPlacementOperation.$inferInsert,
      "mailboxId" | "placement" | "requestHash"
    >
  > = {}
) => {
  const [row] = await postgres.database
    .insert(mailPlacementOperation)
    .values({
      actorUserId,
      createdAt: stale,
      id: randomUUID(),
      mailboxId,
      messageIds: ["message"],
      placement: "done",
      requestHash: "hash",
      requestId: randomUUID(),
      requestedMessageIds: ["message"],
      status,
      threadId: "thread",
      updatedAt,
      ...options,
    })
    .returning({
      digest: placementReceiptDigest,
      id: mailPlacementOperation.id,
    });
  return `placement/${row.id}/${row.digest}`;
};

const executionStates = {
  dispatched: { owner: "worker", phase: "dispatched" },
  "follow-up": {
    owner: null,
    phase: "follow-up",
    work: { kind: "retire-snoozes", result: { targets: [] }, snoozes: [] },
  },
  uncertain: null,
} satisfies Record<
  string,
  typeof mailCommandReceipt.$inferSelect.executionState
>;

const seedCommand = async (
  status: keyof typeof executionStates,
  claimedAt: Date | null = stale,
  createdAt: Date | null = stale
) => {
  const requestId = randomUUID();
  const requestHash = createHash("sha256")
    .update(JSON.stringify({ actorUserId, ...input }))
    .digest("hex");
  const [row] = await postgres.database
    .insert(mailCommandReceipt)
    .values({
      actorUserId,
      claimedAt,
      createdAt,
      executionState: executionStates[status],
      mailboxId,
      requestHash,
      requestId,
      result:
        status === "uncertain"
          ? { receipt: { requestId, status }, targets: [] }
          : null,
    })
    .returning({ digest: commandReceiptDigest, key: commandReceiptKey });
  return { reference: `command/${row.key}/${row.digest}`, requestId };
};

const retire = async (...entries: string[]) => {
  const references = parseRetirableReceiptBatch(entries.join(","));
  await postgres.database.transaction(async (tx) => {
    const [state] = await tx
      .select()
      .from(personalGmailOwnership)
      .where(eq(personalGmailOwnership.mailboxId, mailboxId))
      .for("update");
    await retireUnknownReceipts(tx, references, {
      mailboxId,
      state,
      workflowRunId,
    });
  });
};

const recordVerified = async (
  entry: string,
  decision: "applied" | "not-applied"
) => {
  const [reference] = parseRetirableReceiptBatch(entry);
  await postgres.database.transaction(async (tx) => {
    const [state] = await tx
      .select()
      .from(personalGmailOwnership)
      .where(eq(personalGmailOwnership.mailboxId, mailboxId))
      .for("update");
    const options = {
      decision,
      mailboxId,
      requireStale: false,
      state,
      workflowRunId,
    } as const;
    if (reference.kind === "placement") {
      await recordPlacementReconciliation(tx, reference, options);
    } else {
      await recordCommandReconciliation(tx, reference, options);
    }
  });
};

const receipts = async () => ({
  commands: await postgres.database
    .select()
    .from(mailCommandReceipt)
    .orderBy(mailCommandReceipt.requestId),
  ownership: await postgres.database.select().from(personalGmailOwnership),
  placements: await postgres.database
    .select()
    .from(mailPlacementOperation)
    .orderBy(mailPlacementOperation.id),
});
const reviews = async () =>
  await postgres.database.select().from(personalGmailReconciliation);

const insertUnknown = (kind: string) => postgres.client`
    INSERT INTO "personalGmailReconciliation" ("mailboxId", kind, "operationId", "receiptUpdatedAt", outcome, "workflowRunId")
    VALUES (${mailboxId}, ${kind}, 'receipt', now(), 'unknown', ${workflowRunId})
  `;

describe.skipIf(!canRunTestPostgres())("personal Gmail recovery", () => {
  beforeAll(async () => {
    const migrations = await Promise.all(
      [
        "20261117000040_cynical_ma_gnuci",
        "20261125135544_complete_maria_hill",
        "20261127194122_typical_smasher",
        "20261127202314_handy_squadron_supreme",
        "20261127222816_colorful_sharon_ventura",
        "20261222211928_stiff_blob",
        "20261222215344_optimal_lilandra",
        "20261223011940_parched_squadron_supreme",
        "20261223182604_overrated_flatman",
      ].map(
        async (name) =>
          await readFile(
            new URL(
              `../../database/drizzle/${name}/migration.sql`,
              import.meta.url
            ),
            "utf8"
          )
      )
    );
    postgres = await createTestPostgres(
      "quieter_mail_api_fixture",
      [fixtureSchema, ...migrations].join("\n")
    );
    configureServerEnv({ QUIETER_DEPLOYMENT_ENV: "production" });
    await postgres.database
      .insert(personalGmailOwnership)
      .values({ googleSubject: "subject", mailboxId });
  }, 30_000);

  beforeEach(async () => {
    await postgres.client`TRUNCATE "mailSnooze", "mailSnoozeOperation", "personalGmailAdmission", "mailCommandReceipt", "mailPlacementOperation", "personalGmailReconciliation"`;
    await postgres.database
      .update(personalGmailOwnership)
      .set({ buildId: null, owner: "production", target: null })
      .where(eq(personalGmailOwnership.mailboxId, mailboxId));
  });

  afterAll(async () => {
    configureServerEnv({});
    await postgres?.dispose();
  });

  test.each(["action", "compose"])(
    "PostgreSQL rejects unknown %s outcomes",
    async (kind) => {
      await expect(insertUnknown(kind)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "personal_gmail_reconciliation_outcome",
      });
    }
  );

  test.each(["command", "placement"])(
    "PostgreSQL accepts unknown %s outcomes",
    async (kind) => {
      await insertUnknown(kind);
      await expect(reviews()).resolves.toHaveLength(1);
    }
  );

  test.each(["pending", "uncertain"] as const)(
    "rejects a recent %s placement",
    async (status) => {
      await expect(retire(await seedPlacement(status, recent))).rejects.toThrow(
        "Recovery stopped."
      );
      await expect(reviews()).resolves.toStrictEqual([]);
    }
  );

  test.each(["dispatched", "uncertain"] as const)(
    "requires both command timestamps to be stale for %s",
    async (status) => {
      for (const [claimedAt, createdAt] of [
        [stale, recent],
        [recent, stale],
      ]) {
        const { reference } = await seedCommand(status, claimedAt, createdAt);
        await expect(retire(reference)).rejects.toThrow("Recovery stopped.");
      }
      await expect(reviews()).resolves.toStrictEqual([]);
    }
  );

  test("an active admission prevents retirement of the entire batch", async () => {
    const { reference } = await seedCommand("follow-up");
    const pending = await seedPlacement("pending");
    await postgres.database.insert(personalGmailAdmission).values({
      epoch: 0,
      id: randomUUID(),
      mailboxId,
      source: "production",
    });
    await expect(retire(reference, pending)).rejects.toThrow(
      "Recovery stopped."
    );
    await expect(reviews()).resolves.toStrictEqual([]);
  });

  test("a command with no timestamps remains blocked but cannot be retired", async () => {
    const { reference } = await seedCommand("dispatched", null, null);
    await expect(readPersonalGmailBlockers(mailboxId)).resolves.toHaveLength(1);
    await expect(retire(reference)).rejects.toThrow("Recovery stopped.");
    await expect(reviews()).resolves.toStrictEqual([]);
  });

  test("a placement from another mailbox rolls back earlier command retirements", async () => {
    const { reference } = await seedCommand("dispatched");
    const other = await seedPlacement("pending", stale, { mailboxId: "other" });
    await expect(retire(reference, other)).rejects.toThrow("Recovery stopped.");
    await expect(reviews()).resolves.toStrictEqual([]);
  });

  test.each(["applied", "not-applied"] as const)(
    "records %s for recent uncertain receipts",
    async (decision) => {
      const { reference } = await seedCommand("uncertain", recent, recent);
      await recordVerified(reference, decision);
      await recordVerified(await seedPlacement("uncertain", recent), decision);
      const recorded = await reviews();
      expect(recorded).toHaveLength(2);
      expect(recorded).toContainEqual(
        expect.objectContaining({ kind: "command", outcome: decision })
      );
      expect(recorded).toContainEqual(
        expect.objectContaining({ kind: "placement", outcome: decision })
      );
    }
  );

  test.each(["applied", "not-applied"] as const)(
    "rejects %s for interrupted receipts on unpaused staging",
    async (decision) => {
      await postgres.database
        .update(personalGmailOwnership)
        .set({ buildId: "build", owner: "staging" })
        .where(eq(personalGmailOwnership.mailboxId, mailboxId));
      const { reference } = await seedCommand("dispatched");
      for (const entry of [
        reference,
        await seedPlacement("pending"),
        await seedPlacement("submitting"),
      ]) {
        await expect(recordVerified(entry, decision)).rejects.toThrow(
          "Recovery stopped."
        );
      }
      await expect(reviews()).resolves.toStrictEqual([]);
    }
  );

  test("rejects active staging and allows a paused return to production", async () => {
    const reference = await seedPlacement("uncertain");
    await postgres.database
      .update(personalGmailOwnership)
      .set({ buildId: "build", owner: "staging" })
      .where(eq(personalGmailOwnership.mailboxId, mailboxId));
    await expect(retire(reference)).rejects.toThrow("Recovery stopped.");
    await expect(reviews()).resolves.toStrictEqual([]);
    await postgres.database
      .update(personalGmailOwnership)
      .set({ target: "production" })
      .where(eq(personalGmailOwnership.mailboxId, mailboxId));
    await retire(reference);
    await expect(reviews()).resolves.toHaveLength(1);
  });

  test("rolls back earlier command reviews if a placement changed or was already reviewed", async () => {
    const { reference } = await seedCommand("dispatched");
    const pending = await seedPlacement("pending");
    await expect(
      retire(reference, pending.replace(/[^/]+$/u, digest))
    ).rejects.toThrow("Recovery stopped.");
    await expect(reviews()).resolves.toStrictEqual([]);
    await retire(pending);
    const before = await reviews();
    await expect(retire(reference, pending)).rejects.toThrow(
      "Recovery stopped."
    );
    await expect(reviews()).resolves.toStrictEqual(before);
  });

  test("retires an exact mixed batch once and preserves receipts and ownership", async () => {
    const dispatched = await seedCommand("dispatched");
    const uncertain = await seedCommand("uncertain");
    const entries = [
      await seedPlacement("pending"),
      await seedPlacement("uncertain"),
      dispatched.reference,
      uncertain.reference,
    ];
    const before = await receipts();
    await expect(readPersonalGmailBlockers(mailboxId)).resolves.toHaveLength(1);
    await retire(...entries);
    const recorded = await reviews();
    expect(recorded).toHaveLength(4);
    for (const entry of entries) {
      const [kind, identifier, revision] = entry.split("/");
      expect(recorded).toContainEqual(
        expect.objectContaining({
          kind,
          mailboxId,
          operationId: `${identifier}:${revision}`,
          outcome: "unknown",
          workflowRunId,
        })
      );
    }
    await expect(readPersonalGmailBlockers(mailboxId)).resolves.toStrictEqual(
      []
    );
    await expect(retire(...entries)).rejects.toThrow("Recovery stopped.");
    await expect(reviews()).resolves.toHaveLength(4);
    await expect(receipts()).resolves.toStrictEqual(before);
  });

  test("a concurrent retry waits for retirement and cannot resume a follow-up", async () => {
    const { reference, requestId } = await seedCommand("follow-up");
    const before = await receipts();
    const execute = vi
      .fn<() => Promise<{ targets: [] }>>()
      .mockResolvedValue({ targets: [] });
    const { retry } = await postgres.database.transaction(async (tx) => {
      const [state] = await tx
        .select()
        .from(personalGmailOwnership)
        .where(eq(personalGmailOwnership.mailboxId, mailboxId))
        .for("update");
      await retireUnknownReceipts(tx, parseRetirableReceiptBatch(reference), {
        mailboxId,
        state,
        workflowRunId,
      });
      const pending = executeMailCommandWithReceipt({
        actorUserId,
        execute,
        input,
        requestId,
      });
      await vi.waitFor(async () => {
        const waiting = await tx.execute(sql`
          select distinct pid from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
        `);
        expect(waiting).toHaveLength(1);
      });
      return { retry: pending };
    });
    await expect(retry).resolves.toMatchObject({
      receipt: { replayed: true, requestId, status: "uncertain" },
    });
    expect(execute).not.toHaveBeenCalled();
    await expect(receipts()).resolves.toStrictEqual(before);
  });

  test("a retired command cannot resume a follow-up or lose its idempotency key to cleanup", async () => {
    const { reference, requestId } = await seedCommand("follow-up");
    await retire(reference);
    const before = await receipts();
    const execute = vi.fn<() => Promise<never>>();
    const result = await executeMailCommandWithReceipt({
      actorUserId,
      execute,
      input,
      requestId,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(result.receipt).toStrictEqual({
      replayed: true,
      requestId,
      status: "uncertain",
    });
    await postgres.database.insert(mailCommandReceipt).values({
      actorUserId,
      createdAt: stale,
      mailboxId,
      requestHash: "ordinary",
      requestId: randomUUID(),
    });
    await cleanupMailCommandReceipts(
      new Date(Date.now() + 31 * 24 * 60 * 60_000)
    );
    await expect(receipts()).resolves.toStrictEqual(before);
  });

  test.each(["hide", "return"] as const)(
    "snooze %s cannot confirm a retired placement",
    async (phase) => {
      const snoozeId = randomUUID();
      const leaseToken = randomUUID();
      const destination = phase === "hide" ? "done" : "inbox";
      const guard = { id: snoozeId, leaseToken: null, version: 1 };
      const requestHash = hashMailPlacementRequest({
        actorUserId,
        input: {
          ...input,
          command: { kind: "set-placement", placement: destination },
        },
        snooze:
          phase === "hide"
            ? { ...guard, kind: "snooze-hide" }
            : { ...guard, kind: "snooze-return", trigger: "manual" },
      });
      const entry = await seedPlacement("uncertain", stale, {
        placement: destination,
        requestHash,
      });
      const [operation] = await postgres.database
        .select()
        .from(mailPlacementOperation);
      const common = {
        actorUserId,
        createdAt: stale,
        mailboxId,
        status: "uncertain",
        threadId: operation.threadId,
        updatedAt: stale,
      } as const;
      const [row] = await postgres.database
        .insert(mailSnooze)
        .values({
          ...common,
          hiddenMessageIds: ["message"],
          hideRequestId: phase === "hide" ? operation.requestId : randomUUID(),
          id: snoozeId,
          knownIncomingMessageIds: ["message"],
          leaseToken,
          leaseUntil: new Date(Date.now() + 60_000),
          returnAt: recent,
          returnRequestId: phase === "return" ? operation.requestId : null,
          timeZone: "UTC",
          version: 1,
        })
        .returning();
      const [journal] = await postgres.database
        .insert(mailSnoozeOperation)
        .values({
          ...common,
          expectedVersion: 0,
          id: randomUUID(),
          kind: phase === "hide" ? "snooze" : "return-now",
          requestHash,
          requestId: operation.requestId,
          snoozeId,
        })
        .returning();
      await retire(entry);
      const revisions = () =>
        postgres.database
          .select({ revision: mailbox.contentRevision })
          .from(mailbox)
          .where(eq(mailbox.id, mailboxId));
      const before = await revisions();
      await expect(
        confirmObservedPlacement({ leaseToken, operation, phase, row })
      ).resolves.toBe("reconciled");
      await expect(
        postgres.database.select().from(mailPlacementOperation)
      ).resolves.toStrictEqual([operation]);
      await expect(
        postgres.database.select().from(mailSnooze)
      ).resolves.toStrictEqual([row]);
      await expect(
        postgres.database.select().from(mailSnoozeOperation)
      ).resolves.toStrictEqual([journal]);
      await expect(revisions()).resolves.toStrictEqual(before);
    }
  );

  test("supersession skips only the retired submitting placement on a thread", async () => {
    await retire(await seedPlacement("submitting"));
    const {
      placements: [retired],
    } = await receipts();
    await seedPlacement("pending");
    await postgres.database.transaction(async (tx) => {
      await supersedeLockedMailPlacement(tx, {
        mailboxId,
        provider: "gmail",
        snoozeScope: "none",
        threadIds: ["thread"],
      });
    });
    const { placements } = await receipts();
    expect(placements).toHaveLength(2);
    expect(placements).toContainEqual(retired);
    expect(placements).toContainEqual(
      expect.objectContaining({ status: "superseded" })
    );
  });

  test("supersession preserves retired placements and a changed digest blocks switching again", async () => {
    await retire(await seedPlacement("pending"));
    const before = await receipts();
    await postgres.database.transaction(async (tx) => {
      await supersedeLockedMailPlacement(tx, {
        mailboxId,
        provider: "gmail",
        snoozeScope: "none",
        threadIds: ["thread"],
      });
    });
    await expect(receipts()).resolves.toStrictEqual(before);
    await expect(readPersonalGmailBlockers(mailboxId)).resolves.toStrictEqual(
      []
    );
    await postgres.database
      .update(mailPlacementOperation)
      .set({ message: "changed" })
      .where(eq(mailPlacementOperation.mailboxId, mailboxId));
    await expect(readPersonalGmailBlockers(mailboxId)).resolves.toHaveLength(1);
  });
});

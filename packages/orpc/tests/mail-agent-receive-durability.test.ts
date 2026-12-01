import type { managedMailMessage } from "@quieter/database/schema";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { captureManagedMessageMemory } from "../src/ai-memory-capture";
import type { enqueueMailAgentMessage } from "../src/mail-agent/inbox";
import type {
  ensureMailImportanceWork,
  processPendingMailImportance,
} from "../src/mail-importance";
import type { publishMailboxChange } from "../src/mailbox-changes";
import type {
  getManagedAutomationOwner,
  loadManagedAutomationMessage,
  processManagedMailAutomation,
} from "../src/managed-mail/automation";
import type { appendManagedMailboxContentChange } from "../src/managed-mail/changes";
import type { inheritManagedThreadLabels } from "../src/managed-mail/labels/repository";
import { getManagedDeliveredTo } from "../src/managed-mail/messages/delivery-address";
import { recordInboundManagedMessage } from "../src/managed-mail/messages/ingestion";
import type { applyManagedRulesToMessage } from "../src/managed-mail/rules/evaluator";
import type { observeReminderMail } from "../src/reminders/service";
import type { handleSnoozeInbound } from "../src/snooze/service";
import type {
  processMailVerificationCode,
  reportPendingMailboxVerificationCodeUsage,
} from "../src/verification-codes";

type IncomingRecord = Pick<
  typeof managedMailMessage.$inferSelect,
  | "createdAt"
  | "headers"
  | "id"
  | "mailboxId"
  | "providerMessageId"
  | "threadId"
>;

const fixtures = vi.hoisted(() => {
  const catchAllTargets: { domain: string; id: string }[] = [];
  const messages: IncomingRecord[] = [];
  return {
    catchAllTargets,
    enqueue: vi.fn<typeof enqueueMailAgentMessage>(),
    memory: vi.fn<typeof captureManagedMessageMemory>(),
    messages,
    publish: vi.fn<typeof publishMailboxChange>(),
    snooze: vi.fn<typeof handleSnoozeInbound>(),
  };
});

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fake implements the ingestion database methods only.
vi.mock("@quieter/database/client", async () => {
  const { getTableName } = await import("drizzle-orm");
  const database = {
    insert: () => ({
      values: (value: IncomingRecord) => ({
        onConflictDoNothing: () => ({
          returning: () => {
            if (
              fixtures.messages.some(
                (message) =>
                  message.providerMessageId === value.providerMessageId &&
                  message.mailboxId === value.mailboxId
              )
            ) {
              return [];
            }
            fixtures.messages.push(value);
            return [value];
          },
        }),
      }),
    }),
    select: () => ({
      from: (table: Parameters<typeof getTableName>[0]) => {
        const tableName = getTableName(table);
        const routedRows =
          tableName === "mailDomain"
            ? fixtures.catchAllTargets
            : fixtures.messages;
        const rows =
          tableName === "mailbox"
            ? [{ emailAddress: "team@example.test", id: "mailbox" }]
            : routedRows;
        const query = {
          for: () => query,
          innerJoin: () => query,
          limit: () => rows,
          // oxlint-disable-next-line unicorn/no-thenable -- Drizzle queries can be awaited before limit is applied.
          then: async (onFulfilled?: (values: typeof rows) => unknown) =>
            await onFulfilled?.(rows),
          where: () => query,
        };
        return query;
      },
    }),
    update: () => ({ set: () => ({ where: () => {} }) }),
  };
  return {
    db: {
      ...database,
      transaction: async <Result>(
        run: (transaction: typeof database) => Promise<Result>
      ): Promise<Result> => await run(database),
    },
  };
});

vi.mock(import("../src/mail-agent/inbox"), () => ({
  enqueueMailAgentMessage: fixtures.enqueue,
}));
vi.mock(import("../src/reminders/service"), () => ({
  observeReminderMail: vi.fn<typeof observeReminderMail>().mockResolvedValue(),
}));
vi.mock(import("../src/snooze/service"), () => ({
  handleSnoozeInbound: fixtures.snooze,
}));
vi.mock(import("../src/ai-memory-capture"), () => ({
  captureManagedMessageMemory: fixtures.memory,
}));
vi.mock(import("../src/mail-importance"), () => ({
  ensureMailImportanceWork: vi.fn<typeof ensureMailImportanceWork>(),
  processPendingMailImportance: vi.fn<typeof processPendingMailImportance>(),
}));
vi.mock(import("../src/mailbox-changes"), () => ({
  publishMailboxChange: fixtures.publish,
}));
vi.mock(import("../src/managed-mail/changes"), () => ({
  appendManagedMailboxContentChange:
    vi.fn<typeof appendManagedMailboxContentChange>(),
}));
vi.mock(import("../src/verification-codes"), () => ({
  processMailVerificationCode: vi.fn<typeof processMailVerificationCode>(),
  reportPendingMailboxVerificationCodeUsage:
    vi.fn<typeof reportPendingMailboxVerificationCodeUsage>(),
}));
vi.mock(import("../src/managed-mail/automation"), () => ({
  getManagedAutomationOwner: vi.fn<typeof getManagedAutomationOwner>(),
  loadManagedAutomationMessage: vi.fn<typeof loadManagedAutomationMessage>(),
  processManagedMailAutomation: vi.fn<typeof processManagedMailAutomation>(),
}));
vi.mock(import("../src/managed-mail/labels/repository"), () => ({
  inheritManagedThreadLabels: vi.fn<typeof inheritManagedThreadLabels>(),
}));
vi.mock(import("../src/managed-mail/rules/evaluator"), () => ({
  applyManagedRulesToMessage: vi
    .fn<typeof applyManagedRulesToMessage>()
    .mockResolvedValue({ error: null, matched: false }),
}));

const arrival = new Date("2026-10-22T12:00:00Z");
const input = {
  providerMessageId: "delivery",
  rawMessage: Buffer.from(
    "From: sender@example.test\r\nTo: team@example.test\r\nSubject: New mail\r\n\r\nHello"
  ),
  rawObjectBucket: "local-mail",
  rawObjectKey: "delivery.eml",
  rawObjectProvider: "s3" as const,
  rawSizeBytes: 100,
  receivedAt: arrival,
  recipients: ["team@example.test"],
};

describe("durable managed mail action receive", () => {
  beforeEach(() => {
    fixtures.catchAllTargets.length = 0;
    fixtures.messages.length = 0;
    fixtures.snooze.mockReset().mockResolvedValue();
    fixtures.memory.mockReset().mockResolvedValue(null);
    fixtures.publish.mockReset().mockResolvedValue();
    fixtures.enqueue
      .mockReset()
      .mockResolvedValue({ admitted: 1, status: "handed_off" });
  });

  test("publishes persisted mail while slow context capture is still blocked", async () => {
    const started = Promise.withResolvers<boolean>();
    const release = Promise.withResolvers<boolean>();
    const published = Promise.withResolvers<boolean>();
    fixtures.memory.mockImplementation(async () => {
      started.resolve(true);
      await release.promise;
      return null;
    });
    fixtures.publish.mockImplementation(async () => {
      published.resolve(true);
      await Promise.resolve();
    });
    let acknowledged = false;
    const receipt = recordInboundManagedMessage(input).then((result) => {
      acknowledged = true;
      return result;
    });
    await Promise.all([started.promise, published.promise]);
    expect(fixtures.messages).toHaveLength(1);
    expect(acknowledged).toBeFalsy();
    release.resolve(true);
    await expect(receipt).resolves.toContain("mailbox");
  });

  test("keeps the actual delivery recipients scoped to each mailbox", async () => {
    fixtures.catchAllTargets.push({ domain: "example.test", id: "catch-all" });

    await recordInboundManagedMessage({
      ...input,
      rawMessage: Buffer.from(
        "From: sender@example.test\r\nTo: team@example.test\r\nX-Quieter-Envelope-To: forged@example.test\r\n\r\nHello"
      ),
      recipients: ["team@example.test", "orders@example.test"],
    });

    const deliveryByMailbox = Object.fromEntries(
      fixtures.messages.map(({ headers, mailboxId }) => [
        mailboxId,
        getManagedDeliveredTo(headers),
      ])
    );
    expect(deliveryByMailbox).toStrictEqual({
      "catch-all": ["orders@example.test"],
      mailbox: ["team@example.test"],
    });
  });

  test("ignores sender-provided delivery headers stored on older messages", () => {
    expect(
      getManagedDeliveredTo([
        { name: "x-quieter-envelope-to", value: "forged@example.test" },
        { name: "delivered-to", value: "forged@example.test" },
      ])
    ).toHaveLength(0);
  });

  test("withholds receive acknowledgement until the durable inbox write completes", async () => {
    const started = Promise.withResolvers<boolean>();
    const durable = Promise.withResolvers<boolean>();
    fixtures.enqueue.mockImplementation(async () => {
      started.resolve(true);
      await durable.promise;
      return { admitted: 1, status: "handed_off" };
    });
    let acknowledged = false;
    const receipt = recordInboundManagedMessage(input).then((result) => {
      acknowledged = true;
      return result;
    });
    await Promise.race([started.promise, receipt]);
    expect(acknowledged).toBeFalsy();
    durable.resolve(true);
    await expect(receipt).resolves.toContain("mailbox");
    expect(fixtures.messages[0]?.createdAt).toStrictEqual(arrival);
  });

  test("retries enqueue after a persisted-message failure without changing original arrival time", async () => {
    fixtures.enqueue.mockRejectedValueOnce(new Error("Inbox unavailable"));
    await expect(recordInboundManagedMessage(input)).rejects.toThrow(
      "Inbox unavailable"
    );
    expect(fixtures.messages).toHaveLength(1);

    await expect(
      recordInboundManagedMessage({
        ...input,
        receivedAt: new Date("2026-10-23T12:00:00Z"),
      })
    ).resolves.toContain("mailbox");
    expect(fixtures.messages).toHaveLength(1);
    expect(fixtures.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ receivedAt: arrival })
    );
  });

  test("observes canonical persisted mail when the durable agent inbox is unavailable", async () => {
    fixtures.enqueue.mockRejectedValue(new Error("Inbox unavailable"));
    const observed: string[] = [];
    // oxlint-disable-next-line eslint/require-await -- The observer double inspects already persisted fixture state.
    fixtures.snooze.mockImplementation(async ({ messageId }) => {
      if (!fixtures.messages.some((message) => message.id === messageId)) {
        throw new Error("Message is not persisted.");
      }
      observed.push(messageId);
    });

    await expect(recordInboundManagedMessage(input)).rejects.toThrow(
      "Inbox unavailable"
    );

    expect(observed).toStrictEqual(
      fixtures.messages.map((message) => message.id)
    );
    expect(observed).toHaveLength(1);
  });

  test("retries a failed Snooze observer against the existing canonical message", async () => {
    fixtures.snooze.mockRejectedValueOnce(new Error("Snooze unavailable"));

    await expect(recordInboundManagedMessage(input)).rejects.toThrow(
      "Snooze unavailable"
    );
    await expect(recordInboundManagedMessage(input)).resolves.toContain(
      "mailbox"
    );

    expect(fixtures.messages).toHaveLength(1);
    expect(fixtures.snooze).toHaveBeenLastCalledWith(
      expect.objectContaining({ messageId: fixtures.messages[0]?.id })
    );
  });
});

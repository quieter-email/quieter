import { createMailUndoController } from "@quieter/app/lib/mail-undo";
import type {
  MailUndoController,
  MailUndoExecution,
  MailUndoScope,
} from "@quieter/app/lib/mail-undo";
import type {
  MailUndoItem,
  MailUndoOffer,
  MailUndoReceiptId,
} from "@quieter/mail/undo";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

const firstId: MailUndoReceiptId =
  "message:00000000-0000-4000-8000-000000000001";
const secondId: MailUndoReceiptId =
  "snooze:00000000-0000-4000-8000-000000000002";
const thirdId: MailUndoReceiptId =
  "placement:00000000-0000-4000-8000-000000000003";
const controllers = new Set<MailUndoController>();
const scope: MailUndoScope = {
  accountId: "account",
  mailboxIds: new Set(["a", "b"]),
  sessionId: "session",
};

const setup = () => {
  const executeUndo = vi.fn<MailUndoExecution>(async ({ input }) => {
    const items = input.receipts.map((receiptId): MailUndoItem => ({
      messageIds: ["message"],
      receiptId,
      replayed: false,
      status: "compensated",
      threadId: "thread",
    }));
    return await Promise.resolve({ items, mailboxId: input.mailboxId });
  });
  const controller = createMailUndoController(executeUndo);
  controllers.add(controller);
  controller.setScope(scope);
  const gesture = controller.beginGesture();
  if (gesture === null) {
    throw new Error("The configured fixture must begin a gesture.");
  }
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const a: MailUndoOffer = {
    mailboxId: "a",
    receipts: [{ expiresAt, id: firstId }],
  };
  const b: MailUndoOffer = {
    mailboxId: "b",
    receipts: [{ expiresAt, id: secondId }],
  };
  return { a, b, controller, executeUndo, gesture };
};

describe("scoped mail Undo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-16T15:00:00.000Z"));
  });

  afterEach(() => {
    for (const controller of controllers) {
      controller.dispose();
    }
    controllers.clear();
    vi.useRealTimers();
  });

  describe("scoped Undo source execution", () => {
    test("preserves per-message partial outcomes beside a rejected source and does not retry consumed identities", async () => {
      const { a, b, controller, executeUndo, gesture } = setup();
      const denied = new Error("Permission was removed.", {
        cause: { status: 403 },
      });
      const response = Promise.resolve({
        items: [
          {
            messageIds: ["changed"],
            receiptId: firstId,
            replayed: false,
            status: "compensated",
            threadId: "thread",
          },
          {
            code: "newer_intent",
            message: "A newer action changed this mail.",
            messageIds: ["newer"],
            receiptId: firstId,
            replayed: false,
            status: "changed",
            threadId: "thread",
          },
        ],
        mailboxId: "a",
      });
      executeUndo.mockImplementation(async ({ input }) => {
        if (input.mailboxId === "b") {
          throw denied;
        }
        return await response;
      });
      controller.publishOffer({ gesture, offer: a });
      controller.publishOffer({ gesture, offer: b });
      await controller.execute();
      const snapshot = controller.state.get();
      expect(snapshot).toMatchObject({ kind: "completed" });
      if (snapshot.kind !== "completed") {
        throw new Error("Both source outcomes must be retained.");
      }
      const acknowledged = snapshot.lastCompletion.sources.find(
        (source) => source.kind === "acknowledged"
      );
      if (acknowledged?.kind !== "acknowledged") {
        throw new Error("The acknowledged source must remain available.");
      }
      expect(acknowledged.result).toMatchObject({ mailboxId: "a" });
      expect(acknowledged.result.items).toHaveLength(2);
      expect(acknowledged.result.items).toContainEqual(
        expect.objectContaining({ status: "compensated" })
      );
      expect(acknowledged.result.items).toContainEqual(
        expect.objectContaining({ status: "changed" })
      );
      expect(snapshot.lastCompletion.sources).toContainEqual(
        expect.objectContaining({
          failure: { error: denied, kind: "request" },
          kind: "unconfirmed",
          mailboxId: "b",
          receiptIds: [secondId],
        })
      );
      controller.publishOffer({ gesture, offer: a });
      controller.publishOffer({ gesture, offer: b });
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledTimes(2);
      expect(executeUndo.mock.calls.map(([request]) => request)).toContainEqual(
        expect.objectContaining({
          input: { mailboxId: "a", receipts: [firstId] },
          scope: { accountId: "account", sessionId: "session" },
        })
      );
      expect(executeUndo.mock.calls.map(([request]) => request)).toContainEqual(
        expect.objectContaining({
          input: { mailboxId: "b", receipts: [secondId] },
        })
      );
    });

    test("retains a late partition during a request and sends it only on the next explicit execute", async () => {
      const { a, b, controller, executeUndo, gesture } = setup();
      const deferred = Promise.withResolvers<unknown>();
      executeUndo.mockReturnValueOnce(deferred.promise);
      controller.publishOffer({ gesture, offer: a });
      const first = controller.execute();
      controller.publishOffer({ gesture, offer: b });
      expect(controller.execute()).toBe(first);
      deferred.resolve({
        items: [
          {
            messageIds: ["message"],
            receiptId: firstId,
            replayed: false,
            status: "compensated",
            threadId: "thread",
          },
        ],
        mailboxId: "a",
      });
      await first;
      expect(controller.state.get()).toMatchObject({
        eligibleMailboxIds: ["b"],
        kind: "offered",
        lastCompletion: { sources: [{ result: { mailboxId: "a" } }] },
      });
      expect(executeUndo).toHaveBeenCalledOnce();
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledTimes(2);
      expect(
        executeUndo.mock.calls.map(([request]) => request.input)
      ).toContainEqual({ mailboxId: "a", receipts: [firstId] });
      expect(
        executeUndo.mock.calls.map(([request]) => request.input)
      ).toContainEqual({ mailboxId: "b", receipts: [secondId] });
    });
  });

  describe("Undo scope and gesture ownership", () => {
    test("a newer gesture without an offer fences an older completion and late publication", async () => {
      const { a, b, controller, executeUndo, gesture } = setup();
      const deferred = Promise.withResolvers<unknown>();
      executeUndo.mockReturnValue(deferred.promise);
      controller.publishOffer({ gesture, offer: a });
      const old = controller.execute();
      const newer = controller.beginGesture();
      await expect(old).resolves.toBeUndefined();
      expect(newer).not.toBe(gesture);
      expect(controller.publishOffer({ gesture, offer: b })).toBe("ignored");
      deferred.reject(new Error("Old private failure."));
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.state.get()).toMatchObject({ kind: "idle" });
      expect(controller.state.get()).not.toHaveProperty("lastCompletion");
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledOnce();
    });

    test.each([
      {
        accountId: "account",
        mailboxIds: new Set(["a", "b"]),
        sessionId: "other-session",
      },
      {
        accountId: "account",
        mailboxIds: new Set(["b"]),
        sessionId: "session",
      },
    ])(
      "fences old work after an effective scope changes away and back",
      async (changed) => {
        const { a, controller, executeUndo, gesture } = setup();
        const deferred = Promise.withResolvers<unknown>();
        executeUndo.mockReturnValue(deferred.promise);
        controller.publishOffer({ gesture, offer: a });
        const old = controller.execute();
        controller.setScope(changed);
        controller.setScope(scope);
        await expect(old).resolves.toBeUndefined();
        expect(controller.publishOffer({ gesture, offer: a })).toBe("ignored");
        deferred.reject(new Error("Old account private failure."));
        await Promise.resolve();
        await Promise.resolve();
        expect(controller.state.get()).toMatchObject({
          kind: "idle",
          scope: { accountId: "account" },
        });
        expect(controller.state.get()).not.toHaveProperty("lastCompletion");
        await controller.execute();
        expect(executeUndo).toHaveBeenCalledOnce();
      }
    );
  });

  describe("Undo receipt cutoff and bounded history", () => {
    test("expires receipts independently and a later duplicate cannot extend their first deadline", async () => {
      const { controller, executeUndo, gesture } = setup();
      const start = Date.now();
      controller.publishOffer({
        gesture,
        offer: {
          mailboxId: "a",
          receipts: [
            { expiresAt: new Date(start + 1000).toISOString(), id: firstId },
          ],
        },
      });
      controller.publishOffer({
        gesture,
        offer: {
          mailboxId: "b",
          receipts: [
            { expiresAt: new Date(start + 2000).toISOString(), id: secondId },
          ],
        },
      });
      await vi.advanceTimersByTimeAsync(1000);
      controller.publishOffer({
        gesture,
        offer: {
          mailboxId: "a",
          receipts: [
            { expiresAt: new Date(start + 500_000).toISOString(), id: firstId },
          ],
        },
      });
      expect(controller.state.get()).toMatchObject({
        eligibleMailboxIds: ["b"],
        kind: "offered",
      });
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          input: { mailboxId: "b", receipts: [secondId] },
        })
      );
    });

    test("bounds retained identities per source atomically without rejecting independently valid mailbox partitions", async () => {
      const { controller, executeUndo, gesture } = setup();
      const expiresAt = new Date(Date.now() + 60_000).toISOString();
      const ids = Array.from(
        { length: 1000 },
        (_, index): MailUndoReceiptId =>
          `message:10000000-0000-4000-8000-${index.toString().padStart(12, "0")}`
      );
      const receipts = ids.map((id) => ({ expiresAt, id }));
      controller.publishOffer({ gesture, offer: { mailboxId: "a", receipts } });
      controller.publishOffer({ gesture, offer: { mailboxId: "b", receipts } });
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledTimes(2);
      expect(
        controller.publishOffer({
          gesture,
          offer: {
            mailboxId: "a",
            receipts: [
              { expiresAt, id: firstId },
              { expiresAt, id: thirdId },
            ],
          },
        })
      ).toBe("limit");
      expect(
        controller.publishOffer({
          gesture,
          offer: {
            mailboxId: "a",
            receipts: [{ expiresAt, id: firstId }],
          },
        })
      ).toBe("limit");
      await controller.execute();
      expect(executeUndo).toHaveBeenCalledTimes(2);
      expect(controller.state.get()).toMatchObject({ kind: "completed" });
    });
  });

  describe("Undo response association", () => {
    test.each([
      {
        items: [
          {
            messageIds: [],
            receiptId: firstId,
            replayed: false,
            status: "unchanged",
            threadId: "private-thread",
          },
        ],
        mailboxId: "foreign",
      },
      {
        items: [
          {
            messageIds: [],
            receiptId: thirdId,
            replayed: false,
            status: "unchanged",
            threadId: "private-thread",
          },
        ],
        mailboxId: "a",
      },
      { items: [{ privateBody: "foreign private payload" }], mailboxId: "a" },
    ])(
      "discards an invalid source payload while preserving a valid neighboring source",
      async (invalid) => {
        const { a, b, controller, executeUndo, gesture } = setup();
        const invalidResult = Promise.resolve(invalid);
        const validResult = Promise.resolve({
          items: [
            {
              messageIds: [],
              receiptId: secondId,
              replayed: false,
              status: "unchanged",
              threadId: "b-thread",
            },
          ],
          mailboxId: "b",
        });
        executeUndo.mockImplementation(
          async ({ input }) =>
            await (input.mailboxId === "a" ? invalidResult : validResult)
        );
        controller.publishOffer({ gesture, offer: a });
        controller.publishOffer({ gesture, offer: b });
        await controller.execute();
        const snapshot = controller.state.get();
        expect(snapshot).toMatchObject({ kind: "completed" });
        if (snapshot.kind !== "completed") {
          throw new Error("The source association must finish independently.");
        }
        expect(snapshot.lastCompletion.sources).toContainEqual(
          expect.objectContaining({
            failure: { kind: "invalid-response" },
            kind: "unconfirmed",
            mailboxId: "a",
            receiptIds: [firstId],
          })
        );
        const acknowledged = snapshot.lastCompletion.sources.find(
          (source) => source.kind === "acknowledged"
        );
        expect(acknowledged).toMatchObject({
          kind: "acknowledged",
          result: { mailboxId: "b" },
        });
        expect(JSON.stringify(snapshot)).not.toContain("private-thread");
        expect(JSON.stringify(snapshot)).not.toContain(
          "foreign private payload"
        );
        await controller.execute();
        expect(executeUndo).toHaveBeenCalledTimes(2);
      }
    );
  });
});

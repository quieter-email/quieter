import { db } from "@quieter/database/client";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { composeMailOperations } from "../src/mail/compose";
import { dispatchOrdinaryMail } from "../src/mail/dispatch";
import type { createHeldSend } from "../src/scheduled-send/service";

const fixture = vi.hoisted(() => ({
  hold: vi.fn<typeof createHeldSend>(),
  query:
    vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: boolean[][] }>>(),
  send: vi.fn<typeof composeMailOperations.sendMessage>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The proxy driver exposes preference queries without connecting to a database.
vi.mock("@quieter/database/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle(fixture.query) };
});

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The dispatcher uses only the provider send operation.
vi.mock("../src/mail/compose", () => ({
  composeMailOperations: { sendMessage: fixture.send },
}));

vi.mock(import("../src/scheduled-send/service"), () => ({
  createHeldSend: fixture.hold,
}));

vi.mock(import("../src/mail-updates"), () => ({
  withMailUpdate: (handler) => handler,
}));

const request = {
  context: { db, userId: "owner" },
  mailboxId: "mailbox",
  message: {
    attachments: [],
    bodyHtml: "",
    bodyText: "Hello",
    inlineImages: [],
    localId: "compose-message",
    recipients: { bcc: "", cc: "", to: "recipient@example.test" },
    saveStatus: "idle",
    subject: "A message",
    updatedAt: 0,
  },
};

describe(dispatchOrdinaryMail, () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.query.mockResolvedValue({ rows: [[true]] });
    fixture.hold.mockResolvedValue({
      canUndo: true,
      draftId: null,
      errorMessage: null,
      id: "held-send",
      mailboxId: request.mailboxId,
      remainingMs: 2000,
      sendOperationId: request.message.localId,
      status: "held",
      undoUntil: "2026-12-10T12:00:00.000Z",
    });
    fixture.send.mockResolvedValue({
      draftCleanupHandled: true,
      id: "sent-message",
      idempotent: false,
      threadId: "mail-thread",
    });
  });

  test("sends immediately with the provider IDs when a hold is disabled", async () => {
    await expect(
      dispatchOrdinaryMail({ ...request, allowUndoHold: false })
    ).resolves.toMatchObject({
      canUndo: false,
      id: "sent-message",
      status: "accepted",
      threadId: "mail-thread",
    });
    expect(fixture.send).toHaveBeenCalledOnce();
    expect(fixture.hold).not.toHaveBeenCalled();
    expect(fixture.query).not.toHaveBeenCalled();
  });

  test.each([true, undefined])(
    "holds the send when the account enables Undo Send and allowUndoHold is %s",
    async (allowUndoHold) => {
      await expect(
        dispatchOrdinaryMail({ ...request, allowUndoHold })
      ).resolves.toMatchObject({ canUndo: true, status: "held" });
      expect(fixture.hold).toHaveBeenCalledExactlyOnceWith({
        mailboxId: request.mailboxId,
        message: request.message,
        userId: request.context.userId,
      });
      expect(fixture.send).not.toHaveBeenCalled();
    }
  );

  test("sends immediately when the account disables Undo Send", async () => {
    fixture.query.mockResolvedValue({ rows: [[false]] });

    await expect(dispatchOrdinaryMail(request)).resolves.toMatchObject({
      canUndo: false,
      status: "accepted",
    });
    expect(fixture.hold).not.toHaveBeenCalled();
  });

  test("rejects direct sends when the combined body exceeds the byte limit", async () => {
    await expect(
      dispatchOrdinaryMail({
        ...request,
        allowUndoHold: false,
        message: {
          ...request.message,
          bodyHtml: `<p>${"é".repeat(300_000)}</p>`,
          bodyText: "é".repeat(300_000),
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.send).not.toHaveBeenCalled();
  });
});

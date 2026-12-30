import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import type { ScheduledSendStatus } from "@quieter/mail/scheduled-send";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { getGmailComposeSendStatus } from "../src/gmail-compose";
import { composeMailOperations } from "../src/mail/compose";
import type { assertAccessibleMailbox } from "../src/mailbox/service";

const fixture = vi.hoisted(() => ({
  access: vi.fn<typeof assertAccessibleMailbox>(),
  query:
    vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[][] }>>(),
  receipt: vi.fn<typeof getGmailComposeSendStatus>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The proxy driver exposes the real SQL without connecting to a provider.
vi.mock("@quieter/database/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle(fixture.query) };
});

vi.mock(import("../src/mailbox/service"), () => ({
  assertAccessibleMailbox: fixture.access,
}));

vi.mock(import("../src/gmail-compose"), () => ({
  getGmailComposeSendStatus: fixture.receipt,
}));

vi.mock(import("../src/gmail-mailbox-access"), () => ({
  runAuthorizedGmailMailbox: async <Result>(
    _scope: unknown,
    run: (token: string) => Promise<Result>
  ) => await run("test-provider-token"),
}));

const request = {
  context: { userId: "owner" },
  input: { mailboxId: "mailbox", sendOperationId: "operation" },
};

const ambiguous = {
  definitiveRejection: false,
  status: "rejected" as const,
};
const rejected = {
  definitiveRejection: true,
  status: "rejected" as const,
};

describe(composeMailOperations.getClientComposeSendStatus, () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.access.mockResolvedValue({
      capabilities: getMailboxCapabilities({
        provider: "gmail",
        role: "responder",
      }),
      contentRevision: 0,
      emailAddress: "owner@example.test",
      id: request.input.mailboxId,
      organizationId: null,
      provider: "gmail",
    });
    fixture.receipt.mockResolvedValue(ambiguous);
    fixture.query.mockResolvedValue({ rows: [] });
  });

  test.each<[ScheduledSendStatus, object]>([
    ["preparing", { status: "pending" }],
    ["scheduled", { status: "pending" }],
    ["sending", { status: "pending" }],
    ["uncertain", { status: "pending" }],
    ["sent", { id: "sent-message", messageId: "sent-message", status: "sent" }],
    [
      "failed",
      {
        definitiveRejection: true,
        errorMessage: "Delivery failed",
        status: "rejected",
      },
    ],
    [
      "cancelled",
      { cancelled: true, definitiveRejection: true, status: "rejected" },
    ],
  ])("reports client status for a %s delivery", async (status, expected) => {
    fixture.query.mockResolvedValue({
      rows: [
        [
          status === "failed" ? "Delivery failed" : null,
          status === "sent" ? "sent-message" : null,
          status,
        ],
      ],
    });

    await expect(
      composeMailOperations.getClientComposeSendStatus(request)
    ).resolves.toMatchObject(expected);

    expect(fixture.access).toHaveBeenCalledExactlyOnceWith({
      mailboxId: request.input.mailboxId,
      userId: request.context.userId,
    });
    expect(fixture.query).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('from "scheduledMailSend"'),
      expect.arrayContaining([
        request.input.mailboxId,
        request.context.userId,
        request.input.sendOperationId,
      ]),
      "all"
    );
  });

  test.each([ambiguous, rejected])(
    "keeps the receipt %j when no scheduled delivery exists",
    async (receipt) => {
      fixture.receipt.mockResolvedValue(receipt);

      await expect(
        composeMailOperations.getClientComposeSendStatus(request)
      ).resolves.toBe(receipt);
    }
  );

  test("reports pending for a rescheduled send after a definitive provider rejection", async () => {
    fixture.receipt.mockResolvedValue(rejected);
    fixture.query.mockResolvedValue({ rows: [[null, null, "scheduled"]] });

    await expect(
      composeMailOperations.getClientComposeSendStatus(request)
    ).resolves.toMatchObject({ status: "pending" });
  });

  test("includes the scheduled failure's recovery message after a definitive provider rejection", async () => {
    fixture.receipt.mockResolvedValue(rejected);
    const errorMessage = "The draft can be restored.";
    fixture.query.mockResolvedValue({ rows: [[errorMessage, null, "failed"]] });

    await expect(
      composeMailOperations.getClientComposeSendStatus(request)
    ).resolves.toMatchObject({ ...rejected, errorMessage });
  });

  test("returns the internal delivery ID for a managed scheduled send", async () => {
    fixture.access.mockResolvedValue({
      capabilities: getMailboxCapabilities({
        provider: "managed",
        role: "responder",
      }),
      contentRevision: 0,
      emailAddress: "owner@example.test",
      id: request.input.mailboxId,
      organizationId: "org",
      provider: "managed",
    });
    fixture.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [[null, "managed-message-id", "sent"]],
    });

    const status =
      await composeMailOperations.getClientComposeSendStatus(request);
    expect(status).toMatchObject({ id: "managed-message-id", status: "sent" });
    expect(status).not.toHaveProperty("messageId");
  });

  test.each([
    { id: "send", messageId: "message", status: "sent", threadId: "thread" },
    { status: "pending" },
  ] as const)(
    "keeps the provider receipt %j without looking up scheduled delivery",
    async (receipt) => {
      fixture.receipt.mockResolvedValue(receipt);

      await expect(
        composeMailOperations.getClientComposeSendStatus(request)
      ).resolves.toBe(receipt);
      expect(fixture.query).not.toHaveBeenCalled();
    }
  );

  test("keeps the raw provider receipt available to the scheduler", async () => {
    fixture.query.mockResolvedValue({ rows: [[null, null, "sending"]] });

    await expect(
      composeMailOperations.getComposeSendStatus(request)
    ).resolves.toBe(ambiguous);
    expect(fixture.query).not.toHaveBeenCalled();
  });
});

describe(composeMailOperations.sendMessage, () => {
  test("only a scheduled send that fails early may run again", async () => {
    vi.resetAllMocks();
    fixture.access.mockRejectedValue(new Error("connection lost"));
    const send = {
      context: request.context,
      input: {
        mailboxId: request.input.mailboxId,
        message: {
          attachments: [],
          bodyHtml: "",
          bodyText: "Hello",
          inlineImages: [],
          localId: "draft",
          recipients: { bcc: "", cc: "", to: "person@example.test" },
          saveStatus: "saved" as const,
          subject: "Hello",
          updatedAt: 0,
        },
      },
    };
    await expect(
      composeMailOperations.sendMessage({ ...send, scheduledSendId: "held" })
    ).rejects.toMatchObject({ data: { sendNotStarted: true }, status: 500 });
    // A direct send may repeat one that already went out.
    await expect(composeMailOperations.sendMessage(send)).rejects.toThrow(
      "connection lost"
    );
  });
});

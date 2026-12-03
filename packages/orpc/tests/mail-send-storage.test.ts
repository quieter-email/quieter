import { ORPCError } from "@orpc/server";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { sendPreparedMail } from "../src/mail-send";

const fixtures = vi.hoisted(() => ({
  deleteCleanup: vi.fn<() => Promise<void>>(),
  deleteObject: vi.fn<() => Promise<void>>(),
  reserve: vi.fn<() => Promise<unknown>>(),
  storeObject:
    vi.fn<() => Promise<{ bucket: string; key: string; provider: "r2" }>>(),
  tracked: false,
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture implements only the send lookup and cleanup-reference query.
vi.mock("@quieter/database/client", () => ({
  db: {
    delete: () => ({ where: fixtures.deleteCleanup }),
    select: () => ({
      from: () => ({
        where: () => ({
          // oxlint-disable-next-line eslint/require-await -- The database fixture preserves the asynchronous query contract.
          limit: async () => (fixtures.tracked ? [{ id: "send-1" }] : []),
        }),
      }),
    }),
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture controls billing admission outcomes.
vi.mock("@quieter/billing/mail-send-reservation", () => ({
  reserveOrganizationMailSend: fixtures.reserve,
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture observes storage ownership without remote object I/O.
vi.mock("../src/managed-mail/messages/raw-object-lifecycle", () => ({
  storeRawMailObject: fixtures.storeObject,
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture observes deletion without remote object I/O.
vi.mock("../src/managed-mail/messages/raw-object", () => ({
  deleteRawMailObject: fixtures.deleteObject,
  readRawMailObject: vi.fn<() => Promise<Uint8Array>>(),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Sender policy is outside the storage-ownership behavior under test.
vi.mock("../src/organization-mail-policy", () => ({
  OrganizationMailSendError: class OrganizationMailSendError extends Error {
    override name = "OrganizationMailSendError";
  },
  assertOrganizationOwnsVerifiedSenderDomain: vi.fn<() => Promise<void>>(),
}));
vi.mock(import("../src/organization-mail-delivery"), () => ({
  assertOrganizationMailRecipientsNotSuppressed: vi.fn<() => Promise<void>>(),
  recordOrganizationMailFeedback: vi.fn<() => Promise<void>>(),
}));
vi.mock(import("@quieter/observability"), () => ({
  reportError: vi.fn<() => void>(),
}));

const input: Parameters<typeof sendPreparedMail>[0] = {
  id: "send-1",
  idempotencyKey: "request-1",
  messageHeaderId: "<send-1@example.test>",
  organizationId: "organization-1",
  raw: "From: sender@example.test\r\nTo: recipient@example.test\r\n\r\nHello",
  requestHash: "request-hash",
  snapshot: {
    attachments: [],
    bcc: [],
    bodyText: "Hello",
    cc: [],
    headers: [],
    kind: "api",
    rawSizeBytes: 64,
    replyTo: [],
    sender: "sender@example.test",
    sentAt: "2026-12-03T12:00:00.000Z",
    subject: "Hello",
    tags: [],
    to: ["recipient@example.test"],
  },
};

describe("mail send raw object ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixtures.tracked = false;
    fixtures.deleteCleanup.mockResolvedValue();
    fixtures.storeObject.mockResolvedValue({
      bucket: "raw-mail",
      key: "messages/send-1.eml",
      provider: "r2",
    });
    fixtures.deleteObject.mockResolvedValue();
  });

  test.each(["plan_paused", "insufficient_credit"])(
    "deletes an unreserved object after %s admission",
    async (reason) => {
      fixtures.reserve.mockRejectedValueOnce(
        new ORPCError("FORBIDDEN", { data: { reason }, message: reason })
      );

      await expect(sendPreparedMail(input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(fixtures.deleteObject).toHaveBeenCalledExactlyOnceWith({
        bucket: "raw-mail",
        key: "messages/send-1.eml",
        provider: "r2",
      });
      expect(fixtures.deleteCleanup).toHaveBeenCalledOnce();
    }
  );

  test("keeps the object after a valid reservation", async () => {
    fixtures.reserve.mockResolvedValueOnce({
      id: input.id,
      idempotencyKey: input.idempotencyKey,
      requestHash: input.requestHash,
      response: { messageId: "provider-message-1", sent: true },
      snapshot: input.snapshot,
      status: "completed",
    });

    await expect(sendPreparedMail(input)).resolves.toMatchObject({
      id: input.id,
      messageId: "provider-message-1",
      sent: true,
    });
    expect(fixtures.deleteObject).not.toHaveBeenCalled();
    expect(fixtures.deleteCleanup).not.toHaveBeenCalled();
  });

  test("keeps the object when a reservation commit becomes uncertain", async () => {
    // oxlint-disable-next-line eslint/require-await -- The reservation fixture preserves the asynchronous failure contract.
    fixtures.reserve.mockImplementationOnce(async () => {
      fixtures.tracked = true;
      throw new Error("reservation response lost");
    });

    await expect(sendPreparedMail(input)).rejects.toThrow(
      "reservation response lost"
    );
    expect(fixtures.deleteObject).not.toHaveBeenCalled();
    expect(fixtures.deleteCleanup).not.toHaveBeenCalled();
  });

  test("keeps the cleanup row when immediate object deletion fails", async () => {
    fixtures.reserve.mockRejectedValueOnce(new Error("billing unavailable"));
    fixtures.deleteObject.mockRejectedValueOnce(new Error("R2 unavailable"));

    await expect(sendPreparedMail(input)).rejects.toThrow(
      "billing unavailable"
    );
    expect(fixtures.deleteCleanup).not.toHaveBeenCalled();
  });
});

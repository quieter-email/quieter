import type * as Ses from "@aws-sdk/client-sesv2";
import { SESv2ServiceException } from "@aws-sdk/client-sesv2";
import { ORPCError } from "@orpc/server";
import type { consumeRateLimit } from "@quieter/database/rate-limit";
import { reportError } from "@quieter/observability";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { sendPreparedMail } from "../src/mail-send";

const fixtures = vi.hoisted(() => ({
  claim: vi.fn<() => Promise<unknown>>(),
  deleteCleanup: vi.fn<() => Promise<void>>(),
  deleteObject: vi.fn<() => Promise<void>>(),
  read: vi.fn<() => Promise<Uint8Array>>(),
  refusedOften: vi.fn<() => Promise<boolean>>(
    async () => await Promise.resolve(false)
  ),
  reserve: vi.fn<() => Promise<unknown>>(),
  storeObject:
    vi.fn<() => Promise<{ bucket: string; key: string; provider: "r2" }>>(),
  submit: vi.fn<() => Promise<unknown>>(),
  tracked: false,
  update: vi.fn<() => Promise<void>>(),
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
    transaction: fixtures.claim,
    update: () => ({ set: () => ({ where: fixtures.update }) }),
  },
}));
vi.mock(import("@quieter/database/rate-limit"), () => ({
  consumeRateLimit: vi.fn<typeof consumeRateLimit>(),
  isRateLimitUsedUp: fixtures.refusedOften,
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
  readRawMailObject: fixtures.read,
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Sender policy is outside the storage-ownership behavior under test.
vi.mock("../src/organization-mail-policy", async (load) => ({
  ...(await load<Record<string, unknown>>()),
  assertOrganizationOwnsVerifiedSenderDomain: vi.fn<() => Promise<void>>(),
}));
vi.mock(import("../src/organization-mail-delivery"), () => ({
  assertOrganizationMailRecipientsNotSuppressed: vi.fn<() => Promise<void>>(),
  recordOrganizationMailFeedback: vi.fn<() => Promise<void>>(),
}));
vi.mock(import("@quieter/observability"), () => ({
  reportError: vi.fn<() => void>(),
}));

vi.mock(import("@quieter/env/server"), async (load) => {
  const { serverEnv } = await load();
  return { serverEnv: { ...serverEnv, AWS_REGION: "eu-central-1" } };
});
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Only the transport method is exercised.
vi.mock("@aws-sdk/client-sesv2", async (load) => ({
  ...(await load<typeof Ses>()),
  SESv2Client: class {
    send = fixtures.submit;
  },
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

  test("deletes an unreserved object when billing refuses admission", async () => {
    fixtures.reserve.mockRejectedValueOnce(
      new ORPCError("FORBIDDEN", { data: { reason: "insufficient_credit" } })
    );

    await expect(sendPreparedMail(input)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error("mail:send"),
      { operation: "mail:send", status: 403 }
    );
    expect(fixtures.deleteObject).toHaveBeenCalledExactlyOnceWith({
      bucket: "raw-mail",
      key: "messages/send-1.eml",
      provider: "r2",
    });
    expect(fixtures.deleteCleanup).toHaveBeenCalledOnce();
  });

  test("reports an SES rejection once and deletes the stored message", async () => {
    const stored = {
      rawObjectBucket: "raw-mail",
      rawObjectKey: "messages/send-1.eml",
      rawObjectProvider: "r2",
    };
    fixtures.reserve.mockResolvedValueOnce({
      ...input,
      ...stored,
      status: "prepared",
    });
    fixtures.read.mockResolvedValueOnce(Buffer.from(input.raw));
    fixtures.claim.mockResolvedValueOnce({
      ...input,
      ...stored,
      status: "submitting",
    });
    fixtures.submit.mockRejectedValueOnce(
      new SESv2ServiceException({
        $fault: "client",
        $metadata: { httpStatusCode: 403 },
        message: "sender@example.test",
        name: "AccessDeniedException",
      })
    );
    await expect(sendPreparedMail(input)).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error("mail:ses-rejected"),
      { operation: "mail:ses-rejected", status: 403 }
    );
    expect(fixtures.update).toHaveBeenCalledOnce();
    expect(fixtures.deleteObject).toHaveBeenCalledOnce();
  });

  test("keeps the stored message while delivery is uncertain", async () => {
    const stored = {
      rawObjectBucket: "raw-mail",
      rawObjectKey: "messages/send-1.eml",
      rawObjectProvider: "r2",
    };
    fixtures.reserve.mockResolvedValueOnce({
      ...input,
      ...stored,
      status: "prepared",
    });
    fixtures.read.mockResolvedValueOnce(Buffer.from(input.raw));
    fixtures.claim.mockResolvedValueOnce({
      ...input,
      ...stored,
      status: "submitting",
    });
    fixtures.submit.mockRejectedValueOnce(new Error("timed out"));
    await expect(sendPreparedMail(input)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(fixtures.deleteObject).not.toHaveBeenCalled();
  });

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

  test("stops storing messages after many refused sends", async () => {
    fixtures.refusedOften.mockResolvedValueOnce(true);
    await expect(sendPreparedMail(input)).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    expect(fixtures.storeObject).not.toHaveBeenCalled();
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

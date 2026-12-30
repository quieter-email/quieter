import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { handler } from "../src/receipt";

const mocks = vi.hoisted(() => ({
  checkInboundManagedTargets:
    vi.fn<() => Promise<{ hasTarget: boolean; stopped: string[] }>>(),
  counts: new Map<string, number>(),
  recordInboundManagedMessage: vi.fn<() => Promise<string[]>>(),
  returnReceivedMail:
    vi.fn<
      (input: {
        providerMessageId: string;
        recipients: string[];
      }) => Promise<void>
    >(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture supplies only the linked resources read by this handler.
vi.mock("sst", () => ({ Resource: { MailBucket: { name: "mail-bucket" } } }));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture supplies only the request scope used by this handler.
vi.mock("@quieter/database/client", () => ({
  // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Preserve the request scope contract.
  withRequestDatabaseClient: async <Result>(callback: () => Promise<Result>) =>
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Execute the supplied request scope.
    await callback(),
}));
vi.mock(import("@quieter/database/rate-limit"), () => ({
  consumeRateLimit: async ({ key, limit }) => {
    const count = (mocks.counts.get(key) ?? 0) + 1;
    mocks.counts.set(key, count);
    return await Promise.resolve({
      allowed: count <= limit,
      remaining: Math.max(limit - count, 0),
      resetAt: new Date(),
    });
  },
}));
// The real one decides whether mail goes back, with the parts it calls replaced.
vi.mock(import("@quieter/orpc/managed-mail/ingestion"), async (original) => ({
  ...(await original()),
  checkInboundManagedTargets: mocks.checkInboundManagedTargets,
  countUndeliveredInboundMail: vi.fn<() => Promise<void>>(),
  recordInboundManagedMessage: mocks.recordInboundManagedMessage,
}));
vi.mock(import("@quieter/orpc/mail-domain"), () => ({
  returnReceivedMail: mocks.returnReceivedMail,
}));
vi.mock(import("@quieter/billing/organization-mail-usage"), () => ({
  recordInboundOrganizationMailUsage: vi.fn<() => Promise<void>>(),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Every landed object holds the same message.
vi.mock("@aws-sdk/client-s3", () => ({
  GetObjectCommand: vi.fn<() => void>(),
  HeadObjectCommand: vi.fn<() => void>(),
  S3Client: vi.fn<() => { send: () => Promise<unknown> }>(
    // oxlint-disable-next-line prefer-arrow-callback -- The handler constructs it.
    function client() {
      return {
        send: async () =>
          await Promise.resolve({
            Body: { transformToByteArray: () => new Uint8Array([1]) },
            ContentLength: 1,
          }),
      };
    }
  ),
}));
vi.mock(import("../src/mail-object-retention"), () => ({
  deleteMailObjectUnlessTracked: vi.fn<() => Promise<boolean>>(),
}));
vi.mock(import("../src/mail-processing-secrets"), () => ({
  configureMailProcessingSecrets: vi.fn<() => void>(),
}));
vi.mock(import("../src/raw-mail-object"), () => ({
  getCanonicalRawMailBucket: () => "mail-bucket",
  getCanonicalRawMailProvider: () => "s3",
  putRawMailObject: vi.fn<() => Promise<void>>(),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Errors go to the caller instead of the error service.
vi.mock("../src/sentry", () => ({
  reportAwsError: vi.fn<() => void>(),
  withSentry: (_name: string, run: () => Promise<unknown>) => run,
}));

const STOPPED = "stopped@agents.quieter.dev";
const deliver = async (
  input: { source?: string; spam?: string; spf?: string } = {}
) =>
  await handler({
    Records: [
      {
        body: JSON.stringify({
          mail: {
            messageId: "message-1",
            source: input.source ?? "sender@example.com",
          },
          receipt: {
            action: { objectKey: "ses/landing/message-1", type: "S3" },
            recipients: [STOPPED, "open@agents.quieter.dev"],
            spamVerdict: { status: input.spam ?? "PASS" },
            spfVerdict: { status: input.spf ?? "PASS" },
            timestamp: new Date().toISOString(),
            virusVerdict: { status: "PASS" },
          },
        }),
        messageId: "record-1",
      },
    ],
  });

describe("mail to a stopped agent inbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.counts.clear();
    mocks.returnReceivedMail.mockResolvedValue();
    mocks.recordInboundManagedMessage.mockResolvedValue(["open"]);
    mocks.checkInboundManagedTargets.mockResolvedValue({
      hasTarget: true,
      stopped: [STOPPED],
    });
  });

  test("goes back to its sender once, and others still receive it", async () => {
    await deliver();
    await expect(deliver()).resolves.toStrictEqual({ batchItemFailures: [] });

    expect(mocks.returnReceivedMail).toHaveBeenCalledOnce();
    expect(mocks.returnReceivedMail.mock.calls[0]?.[0]).toMatchObject({
      providerMessageId: "message-1",
      recipients: [STOPPED],
    });
    expect(mocks.recordInboundManagedMessage).toHaveBeenCalledTimes(2);
  });

  test("still reaches others when it cannot be returned", async () => {
    mocks.returnReceivedMail.mockRejectedValue(new Error("unavailable"));

    await expect(deliver()).resolves.toStrictEqual({ batchItemFailures: [] });
    expect(mocks.recordInboundManagedMessage).toHaveBeenCalledOnce();
  });

  test.each([
    ["a forged sender", { spf: "FAIL" }],
    ["an unconfirmed sender", { spf: "GRAY" }],
    ["returned mail", { source: "<>" }],
    ["spam", { spam: "FAIL" }],
  ])("is never returned for %s", async (_name, input) => {
    await deliver(input);
    expect(mocks.returnReceivedMail).not.toHaveBeenCalled();
  });
});

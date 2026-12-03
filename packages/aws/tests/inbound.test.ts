import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { handler } from "../src/inbound";

const mocks = vi.hoisted(() => ({
  deleteMailObjectUnlessTracked: vi.fn<() => Promise<boolean>>(),
  putRawMailObject: vi.fn<() => Promise<void>>(),
  recordInboundManagedMessage: vi.fn<() => Promise<string[]>>(),
  recordInboundOrganizationMailUsage: vi.fn<() => Promise<void>>(),
  reportAwsError: vi.fn<() => Promise<void>>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture supplies only the linked resources read by this handler.
vi.mock("sst", () => ({
  Resource: {
    MailBucket: { name: "mail-bucket" },
    MailIngestToken: { value: "test-ingest-token" },
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture supplies only the request scope used by this handler.
vi.mock("@quieter/database/client", () => ({
  // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Preserve the request scope contract.
  withRequestDatabaseClient: async <Result>(callback: () => Promise<Result>) =>
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Execute the supplied request scope.
    await callback(),
}));
vi.mock(import("@quieter/orpc/managed-mail/ingestion"), () => ({
  recordInboundManagedMessage: mocks.recordInboundManagedMessage,
}));
vi.mock(import("@quieter/billing/organization-mail-usage"), () => ({
  recordInboundOrganizationMailUsage: mocks.recordInboundOrganizationMailUsage,
}));
vi.mock(import("../src/mail-object-retention"), () => ({
  deleteMailObjectUnlessTracked: mocks.deleteMailObjectUnlessTracked,
}));
vi.mock(import("../src/mail-processing-secrets"), () => ({
  configureMailProcessingSecrets: vi.fn<() => void>(),
}));
vi.mock(import("../src/raw-mail-object"), () => ({
  canonicalInboundObjectKey: (_provider: string, key: string) => key,
  getCanonicalRawMailBucket: () => "mail-bucket",
  getCanonicalRawMailProvider: () => "s3",
  putRawMailObject: mocks.putRawMailObject,
}));
vi.mock(import("../src/sentry"), () => ({
  reportAwsError: mocks.reportAwsError,
}));

const rawMime = "From: sender@example.com\r\n\r\nHello";

const ingressEvent = () => ({
  body: JSON.stringify({
    providerMessageId: "provider-message-1",
    rawMime,
    receivedAt: "2001-02-03T04:05:06.000Z",
    recipients: ["inbox@example.com"],
  }),
  headers: { authorization: "Bearer test-ingest-token" },
  requestContext: { http: { method: "POST" } },
});

describe(handler, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:11:12.000Z"));
    mocks.deleteMailObjectUnlessTracked.mockResolvedValue(true);
    mocks.putRawMailObject.mockResolvedValue();
    mocks.recordInboundManagedMessage.mockResolvedValue(["mailbox-1"]);
    mocks.recordInboundOrganizationMailUsage.mockResolvedValue();
    mocks.reportAwsError.mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("records inbound usage with the trusted server receipt time", async () => {
    const response = await handler(ingressEvent());

    expect(response.statusCode).toBe(201);
    expect(mocks.recordInboundOrganizationMailUsage).toHaveBeenCalledWith({
      hasVerifiedReceiptTime: true,
      mailboxIds: ["mailbox-1"],
      messageSizeBytes: Buffer.byteLength(rawMime),
      providerMessageId: "provider-message-1",
      receivedAt: new Date("2026-12-03T10:11:12.000Z"),
    });
  });

  test("reports usage accounting failures and keeps the request retryable", async () => {
    const failure = new Error("usage accounting unavailable");
    mocks.recordInboundOrganizationMailUsage.mockRejectedValueOnce(failure);

    const failedResponse = await handler(ingressEvent());
    const retriedResponse = await handler(ingressEvent());

    expect(failedResponse.statusCode).toBe(500);
    expect(retriedResponse.statusCode).toBe(201);
    expect(mocks.reportAwsError).toHaveBeenCalledWith(failure, "MailIngress");
    expect(mocks.recordInboundManagedMessage).toHaveBeenCalledTimes(2);
    expect(mocks.recordInboundOrganizationMailUsage).toHaveBeenCalledTimes(2);
    expect(mocks.deleteMailObjectUnlessTracked).toHaveBeenCalledTimes(2);
  });
});

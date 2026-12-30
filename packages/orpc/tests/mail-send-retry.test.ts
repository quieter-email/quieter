import type * as Ses from "@aws-sdk/client-sesv2";
import { SESv2ServiceException } from "@aws-sdk/client-sesv2";
import type { getOrganizationBillingEntitlement } from "@quieter/billing/entitlements";
import {
  billingAccountSettings,
  mailObjectCleanup,
  member,
  organization,
  organizationMailSendIdempotency,
  rateLimitBucket,
  user,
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

import { sendPreparedMail } from "../src/mail-send";
import type { RawMailObjectReference } from "../src/managed-mail/messages/raw-object";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

const fixture = vi.hoisted(() => ({
  beforeReservation: vi.fn<() => Promise<void>>(),
  database: vi.fn<() => PostgresJsDatabase>(),
  objects: new Map<string, Uint8Array>(),
  submit: vi.fn<() => Promise<unknown>>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The real driver is supplied after the disposable database starts.
vi.mock("@quieter/database/client", () => ({
  get db() {
    return fixture.database();
  },
}));
vi.mock(import("@quieter/billing/entitlements"), async (load) => ({
  ...(await load()),
  getOrganizationBillingEntitlement: vi
    .fn<typeof getOrganizationBillingEntitlement>()
    .mockResolvedValue({
      account: null,
      hasAccess: true,
      hasUnlimitedAccess: true,
      product: null,
    }),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stored messages are kept in memory.
vi.mock("../src/managed-mail/messages/raw-object-lifecycle", () => ({
  // oxlint-disable-next-line eslint/require-await -- The fixture preserves the asynchronous contract.
  storeRawMailObject: async (raw: Uint8Array) => {
    const key = crypto.randomUUID();
    fixture.objects.set(key, raw);
    return { bucket: "raw-mail", key, provider: "r2" };
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Stored messages are kept in memory.
vi.mock("../src/managed-mail/messages/raw-object", () => ({
  // oxlint-disable-next-line eslint/require-await -- The fixture preserves the asynchronous contract.
  deleteRawMailObject: async ({ key }: RawMailObjectReference) => {
    fixture.objects.delete(key);
  },
  // oxlint-disable-next-line eslint/require-await -- The fixture preserves the asynchronous contract.
  readRawMailObject: async ({ rawObjectKey }: { rawObjectKey: string }) => {
    const raw = fixture.objects.get(rawObjectKey);
    if (raw === undefined) {
      throw new Error("The stored message is missing.");
    }
    return Buffer.from(raw);
  },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Sender policy is outside the retry behavior under test.
vi.mock("../src/organization-mail-policy", async (load) => ({
  ...(await load<Record<string, unknown>>()),
  assertOrganizationOwnsVerifiedSenderDomain: vi.fn<() => Promise<void>>(),
}));
vi.mock(import("../src/organization-mail-delivery"), () => ({
  assertOrganizationMailRecipientsNotSuppressed: fixture.beforeReservation,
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
    send = fixture.submit;
  },
}));

const createAttempt = (): Parameters<typeof sendPreparedMail>[0] => ({
  id: crypto.randomUUID(),
  idempotencyKey: "request-1",
  messageHeaderId: `<${crypto.randomUUID()}@example.test>`,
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
});

const refusal = () =>
  new SESv2ServiceException({
    $fault: "client",
    $metadata: { httpStatusCode: 400 },
    message: "refused",
    name: "BadRequestException",
  });

describe.skipIf(!canRunTestPostgres())("retrying a mail send", () => {
  let database: Awaited<ReturnType<typeof createTestPostgres>>;

  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      createTableStatements([
        billingAccountSettings,
        mailObjectCleanup,
        member,
        organization,
        organizationMailSendIdempotency,
        rateLimitBucket,
        user,
      ])
    );
    fixture.database.mockReturnValue(database.database);
    await database.client`INSERT INTO "organization" ("id") VALUES ('organization-1')`;
  }, 60_000);

  afterAll(async () => {
    await database.dispose();
  });

  const readStoredKey = async () => {
    const [row] = await database.client<
      { bodyText: string; rawObjectKey: string | null; status: string }[]
    >`SELECT "snapshot"->>'bodyText' AS "bodyText", "rawObjectKey", "status" FROM "organizationMailSendIdempotency"`;
    return row;
  };

  test("a retry never sends a message whose stored copy another attempt gave up", async () => {
    // The first attempt stops after it stored its message.
    fixture.submit.mockRejectedValue(refusal());
    fixture.beforeReservation.mockResolvedValue();
    const stop = new Error("connection lost");
    const onSubmission = vi.fn<() => void>();
    fixture.beforeReservation.mockRejectedValueOnce(stop);
    await expect(
      sendPreparedMail({ ...createAttempt(), onSubmission })
    ).rejects.toBe(stop);
    // Nothing was submitted, so a held message may simply try again.
    expect(onSubmission).not.toHaveBeenCalled();
    await expect(
      sendPreparedMail({
        ...createAttempt(),
        // oxlint-disable-next-line eslint/require-await -- The fixture preserves the asynchronous contract.
        authorizeSender: async () => {
          throw stop;
        },
        onSubmission,
      })
    ).rejects.toBe(stop);
    expect(onSubmission).not.toHaveBeenCalled();
    await expect(readStoredKey()).resolves.toMatchObject({
      status: "prepared",
    });

    // While the retry prepares, another attempt is refused and gives the copy up.
    fixture.beforeReservation.mockImplementationOnce(async () => {
      await expect(sendPreparedMail(createAttempt())).rejects.toMatchObject({
        code: "BAD_GATEWAY",
      });
    });
    await expect(sendPreparedMail(createAttempt())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(fixture.submit).toHaveBeenCalledOnce();
    expect(fixture.objects.size).toBe(0);
    await expect(readStoredKey()).resolves.toStrictEqual({
      bodyText: "",
      rawObjectKey: null,
      status: "rejected",
    });

    // The next one stores the message again. Its result stays uncertain.
    fixture.submit.mockRejectedValueOnce(new Error("timed out"));
    await expect(sendPreparedMail(createAttempt())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    const kept = await readStoredKey();
    expect(kept).toMatchObject({ bodyText: "Hello", status: "unknown" });
    expect([...fixture.objects.keys()]).toStrictEqual([kept?.rawObjectKey]);

    // The provider would refuse this one, so it is never stored.
    const crowded = createAttempt();
    crowded.idempotencyKey = "request-2";
    crowded.snapshot.bcc = Array.from(
      { length: 50 },
      (_, index) => `recipient-${index}@example.test`
    );
    await expect(sendPreparedMail(crowded)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(fixture.objects.size).toBe(1);
  });
});

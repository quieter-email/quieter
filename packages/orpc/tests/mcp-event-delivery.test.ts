import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import { fullMcpAccess, MCP_MAIL_SCOPE } from "@quieter/auth/mcp";
import type { McpAccount } from "@quieter/auth/mcp";
import { rateLimitBucket } from "@quieter/database/schema";
import { configureServerEnv } from "@quieter/env/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { deliverMcpEvents } from "../src/mcp-events/delivery";
import { enqueueMcpNewMail } from "../src/mcp-events/enqueue";
import { subscribeMcpEvent } from "../src/mcp-events/subscriptions";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

let postgres: Awaited<ReturnType<typeof createTestPostgres>>;
vi.mock(import("@quieter/database/client"), async (original) => ({
  ...(await original()),
  get db() {
    return postgres.database;
  },
}));

const schema = `
  CREATE TABLE "user" (id text PRIMARY KEY, "termsAcceptedAt" timestamp, "onboardingCompletedAt" timestamp);
  CREATE TABLE mailbox (id text PRIMARY KEY, "ownerUserId" text, provider text, "contentRevision" integer, "emailAddress" text, "organizationId" text);
  CREATE TABLE "gmailMessageWork" (id text PRIMARY KEY);
  CREATE TABLE "oauthClient" ("clientId" text PRIMARY KEY, disabled boolean);
  CREATE TABLE "oauthConsent" (id text PRIMARY KEY, "clientId" text, "userId" text, "referenceId" text, scopes jsonb, "mcpAccess" jsonb, "updatedAt" timestamp);
  CREATE TABLE "oauthAccessToken" (id text PRIMARY KEY, "expiresAt" timestamp, revoked timestamp);
  CREATE TABLE "oauthRefreshToken" (id text PRIMARY KEY, "clientId" text, "userId" text, "referenceId" text, scopes jsonb, resources jsonb, "expiresAt" timestamp, revoked timestamp);
  INSERT INTO "user" VALUES ('owner', now(), now());
  INSERT INTO mailbox VALUES ('inbox', 'owner', 'gmail', 0, 'owner@example.test', NULL);
  INSERT INTO "oauthClient" VALUES ('assistant', false);
  INSERT INTO "oauthConsent" VALUES ('consent', 'assistant', 'owner', NULL, '["quieter:mail","offline_access"]', NULL, now());
  INSERT INTO "oauthAccessToken" VALUES ('token', now() + interval '1 hour', NULL);
  INSERT INTO "oauthRefreshToken" VALUES ('refresh', 'assistant', 'owner', NULL, '["quieter:mail","offline_access"]', '["http://localhost:3000/api/mcp"]', now() + interval '1 day', NULL);
`;

const subscribe = async (key = randomBytes(32)) => {
  const account: McpAccount = {
    access: fullMcpAccess,
    clientId: "assistant",
    consentId: "consent",
    email: "owner@example.test",
    expiresAt: new Date(Date.now() + 3_600_000),
    id: "owner",
    name: "Owner",
    offlineAccess: true,
    scope: MCP_MAIL_SCOPE,
    tokenId: "token",
  };
  return await subscribeMcpEvent(account, {
    arguments: { mailboxId: "inbox" },
    delivery: {
      mode: "webhook",
      secret: `whsec_${key.toString("base64")}`,
      url: "https://callbacks.example.org/notify",
    },
    name: "message.received",
    ttlMs: null,
  });
};

describe.skipIf(!canRunTestPostgres())("durable MCP mail delivery", () => {
  let id: string;
  beforeAll(async () => {
    const migrations = await Promise.all(
      [
        "20261215014124_tough_gressill",
        "20261215015523_gorgeous_randall_flagg",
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
      [schema, createTableStatements([rateLimitBucket]), ...migrations].join(
        "\n"
      )
    );
    configureServerEnv({
      AGENT_WEBHOOK_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      BETTER_AUTH_URL: "http://localhost:3000",
      DATABASE_URL: postgres.url,
      QUIETER_DEPLOYMENT_ENV: "local",
      QUIETER_LOCAL_MAIL_TRANSPORT: "fixture",
    });
  }, 30_000);

  beforeEach(async () => {
    await postgres.client`DELETE FROM "mcpEventSubscription"`;
    await postgres.client`DELETE FROM "rateLimitBucket"`;
    await postgres.client`UPDATE "oauthConsent" SET "mcpAccess" = NULL`;
    ({ id } = await subscribe());
    await postgres.database.transaction(async (tx) => {
      await enqueueMcpNewMail(tx, {
        mailboxId: "inbox",
        messageId: "first",
        receivedAt: new Date(),
        threadId: "thread",
      });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    configureServerEnv({});
    await postgres?.dispose();
  });

  test("removing this mailbox from the grant blocks an already queued delivery", async () => {
    const narrowed = {
      ...fullMcpAccess,
      mailboxes: { ids: ["inbox"], kind: "all-except" },
    };
    await postgres.client`UPDATE "oauthConsent" SET "mcpAccess" = ${postgres.client.json(narrowed)}`;
    const receive = vi
      .fn<(_: Request) => Promise<Response>>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const result = await deliverMcpEvents(id, receive);
    expect(receive).not.toHaveBeenCalled();
    expect(result.nextWakeAt).toBeNull();
    await expect(
      postgres.client`SELECT id FROM "mcpEventSubscription"`
    ).resolves.toHaveLength(0);
  });

  test("a second worker cannot send an event while the receiver is handling it", async () => {
    const competing = vi
      .fn<(_: Request) => Promise<Response>>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const received: string[] = [];
    const result = await deliverMcpEvents(id, async (request) => {
      received.push(await request.text());
      await deliverMcpEvents(id, competing);
      return new Response(null, { status: 204 });
    });
    expect(received).toHaveLength(1);
    expect(competing).not.toHaveBeenCalled();
    expect(result.nextWakeAt).toBeNull();
  });

  test("a temporary failure retries with the same event and webhook IDs", async () => {
    const receive = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    const { nextWakeAt } = await deliverMcpEvents(id, receive);
    expect.assert(nextWakeAt !== null);
    vi.setSystemTime(nextWakeAt);
    const result = await deliverMcpEvents(id, receive);
    expect(result.nextWakeAt).toBeNull();
    const requests = receive.mock.calls.map(([request]) => request);
    expect(requests).toHaveLength(2);
    const eventId = requests[0].headers.get("webhook-id");
    expect(eventId).toBeTruthy();
    expect(requests[1].headers.get("webhook-id")).toBe(eventId);
    const events: unknown[] = await Promise.all(
      requests.map(async (request): Promise<unknown> => await request.json())
    );
    expect(events).toMatchObject([
      { data: { messageId: "first" }, eventId },
      { data: { messageId: "first" }, eventId },
    ]);
  });

  test("a late 410 from an old signing key cannot remove a renewed subscription", async () => {
    const newKey = randomBytes(32);
    const { nextWakeAt } = await deliverMcpEvents(id, async () => {
      await subscribe(newKey);
      return new Response(null, { status: 410 });
    });
    expect.assert(nextWakeAt !== null);
    vi.setSystemTime(nextWakeAt);
    const receive = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    await deliverMcpEvents(id, receive);
    expect(receive).toHaveBeenCalledOnce();
    const [[request]] = receive.mock.calls;
    const eventId = request.headers.get("webhook-id");
    const timestamp = request.headers.get("webhook-timestamp");
    const signature = createHmac("sha256", newKey)
      .update(`${eventId}.${timestamp}.${await request.text()}`)
      .digest("base64");
    expect(request.headers.get("webhook-signature")?.split(" ")).toContain(
      `v1,${signature}`
    );
  });

  test("new mail stops adding events once the person used up the day", async () => {
    await postgres.client`UPDATE "rateLimitBucket" SET count = 1000000`;
    await postgres.database.transaction(async (tx) => {
      await enqueueMcpNewMail(tx, {
        mailboxId: "inbox",
        messageId: "second",
        receivedAt: new Date(),
        threadId: "thread",
      });
    });
    await expect(
      postgres.client`SELECT "messageId" FROM "mcpEventDelivery"`
    ).resolves.toMatchObject([{ messageId: "first" }]);
  });
});

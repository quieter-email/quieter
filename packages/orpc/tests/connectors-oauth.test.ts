import { createHash } from "node:crypto";

import type * as DatabaseClientModule from "@quieter/database/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import { connectorProviderSchema } from "../src/connectors/contracts";
import {
  claimConnectorOAuthCallback,
  completeConnectorOAuth,
  createConnectorOAuthRetry,
  retryConnectorOAuth,
  startConnectorOAuth,
} from "../src/connectors/service";

const mocks = vi.hoisted(() => ({
  query:
    vi.fn<
      (query: string, params: unknown[]) => Promise<{ rows: unknown[][] }>
    >(),
  session: vi.fn<() => Promise<unknown>>(),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- The proxy exercises the atomic owner and expiry predicates.
vi.mock("@quieter/database/client", async (importOriginal) => {
  const actual = await importOriginal<typeof DatabaseClientModule>();
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { ...actual, db: drizzle(mocks.query) };
});
// oxlint-disable-next-line vitest/prefer-import-in-mock -- OAuth callbacks only need authenticated identity.
vi.mock("@quieter/auth", () => ({
  auth: { api: { getSession: mocks.session } },
}));
vi.mock(import("@quieter/env/server"), async (importOriginal) => {
  const actual = await importOriginal();
  const configured = {
    BETTER_AUTH_URL: "http://127.0.0.1:3011",
    CONNECTOR_TOKEN_ENCRYPTION_KEY: "test-encryption-key",
    LINEAR_CLIENT_ID: "test-client",
    LINEAR_CLIENT_SECRET: "test-client-secret",
  };
  return {
    ...actual,
    requireServerEnv: (name: keyof typeof actual.serverEnv) =>
      name === "BETTER_AUTH_URL" ? configured.BETTER_AUTH_URL : "test-key",
    serverEnv: { ...actual.serverEnv, ...configured },
  };
});
vi.mock(import("../src/gmail-credential-crypto"), () => ({
  decryptGmailCredentialSecret: () => "test-token",
  encryptGmailCredentialSecret: () => "encrypted-test-token",
}));

describe("connector OAuth state ownership", () => {
  beforeEach(() => {
    mocks.query.mockReset().mockResolvedValue({ rows: [] });
    mocks.session.mockReset().mockResolvedValue({
      session: { id: "session-1" },
      user: { id: "owner-1" },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  test("claims state only for its signed-in owner and session", async () => {
    await expect(
      claimConnectorOAuthCallback({
        headers: new Headers(),
        state: "opaque-state",
      })
    ).resolves.toBeNull();
    const [query, values] = mocks.query.mock.calls[0] ?? [];
    expect(query).toContain('delete from "connectorOAuthState"');
    expect(query).toContain('"connectorOAuthState"."userId" =');
    expect(values).not.toContain("opaque-state");
    expect(values).toContain(
      createHash("sha256").update("opaque-state").digest("hex")
    );
    expect(query).toContain('"connectorOAuthState"."sessionHash" =');
    expect(values).toContain("owner-1");
  });

  test("requires authentication before consuming any pending connection", async () => {
    mocks.session.mockResolvedValueOnce(null);
    await expect(
      claimConnectorOAuthCallback({
        headers: new Headers(),
        state: "opaque-state",
      })
    ).resolves.toBeNull();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  test("retires Calendar connector authorization without using legacy tokens", async () => {
    const now = new Date();
    mocks.query.mockResolvedValueOnce({
      rows: [
        [
          "verifier",
          null,
          now,
          new Date(now.getTime() + 60_000),
          "opaque-state",
          "google_calendar",
          "/calendar",
          createHash("sha256").update("session-1").digest("hex"),
          "owner-1",
        ],
      ],
    });
    const request = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", request);
    await expect(
      claimConnectorOAuthCallback({
        headers: new Headers(),
        state: "opaque-state",
      })
    ).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(
      mocks.query.mock.calls.some(([query]) =>
        query.includes('insert into "connectorCredential"')
      )
    ).toBeFalsy();
    expect(
      connectorProviderSchema.safeParse("google_calendar").success
    ).toBeFalsy();
  });

  test.each([
    "//attacker.example/calendar",
    "/\\attacker.example/calendar",
    "/calendar\n/other",
    "https://attacker.example/calendar",
    "/safe/..//attacker.example/calendar",
  ])("rejects an escaping return URL %j", async (returnTo) => {
    await startConnectorOAuth({
      headers: new Headers(),
      provider: "linear",
      returnTo,
      userId: "owner-1",
    });
    const insert = mocks.query.mock.calls.find(([query]) =>
      query.includes('insert into "connectorOAuthState"')
    );
    expect(insert?.[1]).toContain("/settings");
    expect(insert?.[1]).not.toContain(returnTo);
  });

  test("preserves safe return locations through the connection flow", async () => {
    await startConnectorOAuth({
      headers: new Headers(),
      provider: "linear",
      returnTo: "/calendar?view=week#today",
      userId: "owner-1",
    });
    const insert = mocks.query.mock.calls.find(([query]) =>
      query.includes('insert into "connectorOAuthState"')
    );
    expect(insert?.[1]).toContain("/calendar?view=week#today");
  });

  test("consumes a setup retry only in its original session", async () => {
    const now = new Date();
    const sessionHash = createHash("sha256").update("session-1").digest("hex");
    const ticket = await createConnectorOAuthRetry({
      codeVerifier: "previous-attempt",
      connectionId: null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      id: "previous-state",
      provider: "linear",
      returnTo: "/settings?tab=connections",
      sessionHash,
      userId: "owner-1",
    });
    if (ticket === null) {
      throw new Error("Missing setup retry ticket.");
    }
    const params = mocks.query.mock.calls.find(([query]) =>
      query.includes('insert into "verification"')
    )?.[1];
    const digest = createHash("sha256").update(ticket).digest("hex");
    const key = `quieter-connector-retry:${digest}`;
    const owner = `quieter-connector-retry:owner-1:${sessionHash}`;
    expect(params).toContain(key);
    expect(params).toContain(owner);
    expect(params).not.toContain(ticket);

    let available = true;
    mocks.query.mockImplementation(async (query, values) => {
      if (
        available &&
        query.includes('delete from "verification"') &&
        values.includes(key) &&
        values.includes(owner)
      ) {
        available = false;
        return await Promise.resolve({
          rows: [
            [
              JSON.stringify({
                connectionId: null,
                provider: "linear",
                returnTo: "/settings?tab=connections",
              }),
            ],
          ],
        });
      }
      return await Promise.resolve({ rows: [] });
    });
    const input = { headers: new Headers(), ticket, userId: "owner-1" };
    mocks.session.mockResolvedValueOnce({
      session: { id: "different-session" },
      user: { id: "owner-1" },
    });
    await expect(retryConnectorOAuth(input)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const result = await retryConnectorOAuth(input);
    expect(
      new URL(result.authorizationUrl).searchParams.has("state")
    ).toBeTruthy();
    await expect(retryConnectorOAuth(input)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  test("keeps Linear account identity and sanitizes saved return URLs", async () => {
    const now = new Date();
    mocks.query.mockResolvedValueOnce({
      rows: [
        [
          "verifier",
          null,
          now,
          new Date(now.getTime() + 60_000),
          "opaque-state",
          "linear",
          "/\\attacker.example/calendar",
          createHash("sha256").update("session-1").digest("hex"),
          "owner-1",
        ],
      ],
    });
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "test-access",
          expires_in: 3600,
          refresh_token: "test-refresh",
          scope: "read,write",
          token_type: "Bearer",
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          data: {
            organization: { id: "workspace", name: "Workspace" },
            viewer: {
              email: "second@example.com",
              id: "second-subject",
              name: "Second",
            },
          },
        })
      );
    vi.stubGlobal("fetch", request);
    const attempt = await claimConnectorOAuthCallback({
      headers: new Headers(),
      state: "opaque-state",
    });
    if (attempt === null) {
      throw new Error("Missing OAuth fixture attempt.");
    }
    await expect(
      completeConnectorOAuth({
        attempt,
        code: "code",
      })
    ).resolves.toMatchObject({ provider: "linear", returnTo: "/settings" });
    const insert = mocks.query.mock.calls.find(([query]) =>
      query.includes('insert into "connectorCredential"')
    );
    expect(insert?.[1]).toContain("workspace:second-subject");
    expect(insert?.[1]).toContain("second@example.com");
  });
});

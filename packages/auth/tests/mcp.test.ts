import type * as DatabaseClientModule from "@quieter/database/client";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

const fixtures = vi.hoisted(() => ({
  consentScopes: ["quieter:mail", "offline_access"],
  query:
    vi.fn<
      (sql: string, parameters: unknown[]) => Promise<{ rows: unknown[][] }>
    >(),
  tokenScopes: ["quieter:account", "offline_access"],
}));

fixtures.query.mockImplementation(
  async () =>
    await Promise.resolve({
      rows: [
        [
          null,
          "client-a",
          "consent-a",
          fixtures.consentScopes,
          "person@example.com",
          "2030-01-01 00:00:00",
          false,
          "user-a",
          "Person",
          ["http://localhost:3000/api/mcp"],
          fixtures.tokenScopes,
          "access-token-a",
        ],
      ],
    })
);

// oxlint-disable-next-line vitest/prefer-import-in-mock -- Drizzle's PostgreSQL proxy runs the real authorization query.
vi.mock("@quieter/database/client", async (original) => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    ...(await original<typeof DatabaseClientModule>()),
    db: drizzle(fixtures.query),
  };
});

const { getMcpAccount, MCP_ACCOUNT_SCOPE, MCP_MAIL_SCOPE, MCP_OFFLINE_SCOPE } =
  await import("../src/mcp");

const authorizedRequest = () =>
  new Request("http://localhost:3000/api/mcp", {
    headers: { authorization: `Bearer qat_${"a".repeat(32)}` },
  });

describe("MCP account access", () => {
  beforeEach(() => {
    fixtures.query.mockClear();
    fixtures.tokenScopes = [MCP_ACCOUNT_SCOPE, MCP_OFFLINE_SCOPE];
    fixtures.consentScopes = [MCP_MAIL_SCOPE, MCP_OFFLINE_SCOPE];
  });

  test("rejects an account token after the same client is reauthorized for mail only", async () => {
    await expect(getMcpAccount(authorizedRequest())).resolves.toBeNull();
  });

  test("uses only the newest consent for the token reference", async () => {
    await getMcpAccount(authorizedRequest());

    const sql = fixtures.query.mock.calls.at(-1)?.[0];
    expect(sql).toContain(
      '"oauthConsent"."referenceId" = "oauthAccessToken"."referenceId"'
    );
    expect(sql).toContain('"oauthConsent"."referenceId" is null');
    expect(sql).toContain('"oauthAccessToken"."referenceId" is null');
    expect(sql).toContain('order by "oauthConsent"."updatedAt" desc');
  });

  test("keeps a mail token usable while the current consent still grants mail", async () => {
    fixtures.tokenScopes = [MCP_MAIL_SCOPE, MCP_OFFLINE_SCOPE];

    await expect(getMcpAccount(authorizedRequest())).resolves.toMatchObject({
      clientId: "client-a",
      id: "user-a",
      scope: MCP_MAIL_SCOPE,
    });
  });
});

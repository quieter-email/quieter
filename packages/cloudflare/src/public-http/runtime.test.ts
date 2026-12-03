import type { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { withPublicWorkerRequest } from "./runtime";

const mocks = vi.hoisted(() => ({
  consumeRateLimit: vi.fn<typeof consumeRateLimit>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The fixture supplies only the request scope used by this handler.
vi.mock("@quieter/database/client", () => ({
  // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Preserve the request scope contract.
  withRequestDatabaseClient: async <Result>(callback: () => Promise<Result>) =>
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Execute the supplied request scope.
    await callback(),
}));

vi.mock(import("@quieter/orpc/abuse-protection"), () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

describe("public service worker request boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date("2026-12-03T12:01:00Z"),
    });
  });

  test.each([
    ["GET", "/api/messages/message-a", 204],
    ["GET", "/api/send-status", 204],
    ["HEAD", "/api/suppressions", 204],
    ["POST", "/api/send", 429],
    ["GET", "/api/mcp", 429],
  ])(
    "handles %s %s while the pre-auth budget is exhausted",
    async (method, pathname, status) => {
      const response = await withPublicWorkerRequest(
        new Request(`https://quieter.email${pathname}`, {
          headers: { "cf-connecting-ip": "192.0.2.1" },
          method,
        }),
        { waitUntil: vi.fn<(promise: Promise<unknown>) => void>() },
        () => new Response(null, { status: 204 })
      );

      expect(response.status).toBe(status);
    }
  );
});

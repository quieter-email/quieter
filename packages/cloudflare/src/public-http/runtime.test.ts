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
    ["GET", "/api/messages/message-a"],
    ["HEAD", "/api/suppressions"],
    ["GET", "/api/mcp"],
  ])("rejects %s %s before credential handling", async (method, pathname) => {
    const handleCredentialedRequest = vi.fn<() => Response>(
      () => new Response(null)
    );

    const response = await withPublicWorkerRequest(
      new Request(`https://quieter.email${pathname}`, {
        headers: { "cf-connecting-ip": "192.0.2.1" },
        method,
      }),
      { waitUntil: vi.fn<(promise: Promise<unknown>) => void>() },
      handleCredentialedRequest
    );

    expect(response.status).toBe(429);
    expect(mocks.consumeRateLimit).toHaveBeenCalledOnce();
    expect(handleCredentialedRequest).not.toHaveBeenCalled();
  });
});

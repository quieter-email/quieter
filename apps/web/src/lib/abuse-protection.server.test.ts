import { ORPC_BATCH_COUNT_HEADER, ORPC_BATCH_ENDPOINT } from "@quieter/orpc";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import type { cleanupRateLimitBuckets } from "@quieter/orpc/abuse-protection";
import {
  getRequestClientAddress,
  getRequestRateLimit,
} from "@quieter/orpc/http-rate-limits";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

vi.mock(import("@quieter/orpc/abuse-protection"), () => ({
  cleanupRateLimitBuckets: vi.fn<typeof cleanupRateLimitBuckets>(),
  consumeRateLimit: vi.fn<typeof consumeRateLimit>(),
}));

describe("request rate limiting", () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.useRealTimers();
  });

  test("webhook bursts do not consume the interactive login budget", async () => {
    vi.mocked(consumeRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 19,
      resetAt: new Date(),
    });
    const deliveries = await Promise.all(
      Array.from(
        { length: 100 },
        async () =>
          await getRequestRateLimit(
            new Request("https://quieter.email/api/auth/polar/webhooks", {
              method: "POST",
            })
          )
      )
    );
    expect(deliveries.every((result) => result === null)).toBeTruthy();
    const login = await getRequestRateLimit(
      new Request("https://quieter.email/api/auth/sign-in/email", {
        method: "POST",
      })
    );
    expect(login?.policy.group).toBe("auth");
    expect(login?.result.remaining).toBe(19);
    expect(consumeRateLimit).toHaveBeenCalledOnce();
  });

  test("internal Durable Object callbacks bypass public IP rate limiting", async () => {
    const callbacks = await Promise.all([
      getRequestRateLimit(
        new Request("https://quieter.email/api/internal/mail-snooze", {
          method: "POST",
        })
      ),
      getRequestRateLimit(
        new Request("https://quieter.email/api/internal/scheduled-send", {
          method: "POST",
        })
      ),
    ]);
    expect(callbacks).toStrictEqual([null, null]);
    expect(consumeRateLimit).not.toHaveBeenCalled();
  });

  test.each([
    ["GET", "/api/messages/message-a", null],
    ["GET", "/api/send-status", null],
    ["HEAD", "/api/suppressions", null],
    ["POST", "/api/send", "send"],
    ["GET", "/api/mcp", "mcp"],
  ])(
    "selects the pre-auth policy for %s %s",
    async (method, pathname, group) => {
      vi.mocked(consumeRateLimit).mockResolvedValue({
        allowed: true,
        remaining: 59,
        resetAt: new Date(),
      });

      const result = await getRequestRateLimit(
        new Request(`https://quieter.email${pathname}`, { method })
      );

      expect(result?.policy.group ?? null).toBe(group);
    }
  );

  test.each([
    ["GET", "/api/auth/get-session", "auth-session", 300],
    ["HEAD", "/api/desktop/session", "auth-session", 300],
    ["GET", "/api/auth/oauth2/authorize", "oauth-authorize", 60],
    ["GET", "/api/auth/callback/google", "auth-read", 120],
    ["GET", "/api/auth/magic-link/verify", "auth-read", 120],
    ["GET", "/api/auth/oauth2/connections", "auth-read", 120],
    ["GET", "/api/auth/passkey/list-user-passkeys", "auth-read", 120],
    ["GET", "/api/auth/organization/list", "auth-read", 120],
  ])(
    "rate limits database-backed auth %s %s with %s",
    async (method, pathname, group, limit) => {
      vi.mocked(consumeRateLimit).mockResolvedValue({
        allowed: true,
        remaining: limit - 1,
        resetAt: new Date(),
      });

      const result = await getRequestRateLimit(
        new Request(`https://quieter.email${pathname}`, {
          headers: { "cf-connecting-ip": "192.0.2.10" },
          method,
        })
      );

      expect(result?.policy).toMatchObject({ group, limit, windowMs: 60_000 });
      expect(consumeRateLimit).toHaveBeenCalledExactlyOnceWith({
        cost: 1,
        key: `${group}:192.0.2.10`,
        limit,
        windowMs: 60_000,
      });
    }
  );

  test.each([
    "/api/health",
    "/api/o/open-token",
    "/assets/app.js",
    "/home",
    "/openapi.json",
    "/.well-known/oauth-authorization-server/api/auth",
    "/.well-known/oauth-protected-resource/api/mcp",
  ])(
    "keeps safe GET path %s outside the pre-auth limiter",
    async (pathname) => {
      const result = await getRequestRateLimit(
        new Request(`https://quieter.email${pathname}`)
      );

      expect(result).toBeNull();
      expect(consumeRateLimit).not.toHaveBeenCalled();
    }
  );

  test("resolves the trusted request address without trusting forwarded production headers", () => {
    expect(
      getRequestClientAddress(
        new Headers({
          "cf-connecting-ip": " 192.0.2.20 ",
          "x-forwarded-for": "198.51.100.10, 198.51.100.11",
        })
      )
    ).toBe("192.0.2.20");
    expect(
      getRequestClientAddress(
        new Headers({
          "x-forwarded-for": "198.51.100.10, 198.51.100.11",
        })
      )
    ).toBe("unknown");
    expect(getRequestClientAddress(new Headers())).toBe("unknown");
  });

  test("caps fallback identities during an outage and admits traffic after expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T00:00:00Z"));
    vi.mocked(consumeRateLimit).mockRejectedValue(
      new Error("database unavailable")
    );
    const results = await Promise.all(
      Array.from(
        { length: 1001 },
        async (_, index) =>
          await getRequestRateLimit(
            new Request("https://quieter.email/api/auth/sign-in/email", {
              headers: {
                "cf-connecting-ip": `192.0.${Math.floor(index / 256)}.${index % 256}`,
              },
              method: "POST",
            })
          )
      )
    );
    expect(
      results.filter((result) => result?.result.allowed === true)
    ).toHaveLength(1000);
    expect(results.at(-1)?.result.allowed).toBeFalsy();
    vi.setSystemTime(new Date("2026-09-07T00:02:00Z"));
    const recovered = await getRequestRateLimit(
      new Request("https://quieter.email/api/auth/sign-in/email", {
        method: "POST",
      })
    );
    expect(recovered?.result.allowed).toBeTruthy();
  });

  test("charges every operation in one batch write and applies the same fallback cost", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T00:04:00Z"));
    vi.mocked(consumeRateLimit)
      .mockResolvedValueOnce({
        allowed: true,
        remaining: 597,
        resetAt: new Date(),
      })
      .mockRejectedValueOnce(new Error("database unavailable"));
    const request = new Request(
      `https://quieter.email/api/orpc${ORPC_BATCH_ENDPOINT}`,
      {
        headers: {
          [ORPC_BATCH_COUNT_HEADER]: "3",
          "cf-connecting-ip": "192.0.2.5",
          "x-orpc-batch": "buffered",
        },
        method: "POST",
      }
    );
    await getRequestRateLimit(request);
    expect(consumeRateLimit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cost: 3, key: "default:192.0.2.5" })
    );
    const fallback = await getRequestRateLimit(request);
    if (fallback === null) {
      throw new Error("Expected fallback rate limiting");
    }
    expect(fallback.result.remaining).toBe(fallback.policy.limit - 3);
  });
});

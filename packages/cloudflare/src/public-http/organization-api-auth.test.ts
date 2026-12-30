import type {
  cleanupRateLimitBuckets,
  consumeRateLimit,
} from "@quieter/orpc/abuse-protection";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { authorizeOrganizationApiKey } from "./organization-api-auth";

const mocks = vi.hoisted(() => ({
  consumeRateLimit: vi.fn<typeof consumeRateLimit>(),
  hasBillingAccess: vi.fn<() => Promise<boolean>>(),
  isTeamActive: vi.fn<() => Promise<boolean>>(),
  verifyApiKey: vi.fn<
    () => Promise<{
      valid: boolean;
      key: { configId: string; id: string; referenceId: string } | null;
    }>
  >(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- Partial mock avoids initializing server dependencies.
vi.mock("@quieter/auth", () => ({
  auth: { api: { verifyApiKey: mocks.verifyApiKey } },
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Only the API authorization contract is needed here.
vi.mock("@quieter/orpc/organization-mail", () => ({
  organizationHasBillingFeature: mocks.hasBillingAccess,
}));

vi.mock(import("@quieter/orpc/gmail-live/team"), () => ({
  isTeamActive: mocks.isTeamActive,
}));

vi.mock(import("@quieter/orpc/abuse-protection"), () => ({
  cleanupRateLimitBuckets: vi.fn<typeof cleanupRateLimitBuckets>(),
  consumeRateLimit: mocks.consumeRateLimit,
}));

describe("organization API access", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isTeamActive.mockResolvedValue(true);
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 1,
      resetAt: new Date(),
    });
    mocks.verifyApiKey.mockResolvedValue({
      key: { configId: "organization", id: "key-a", referenceId: "team-a" },
      valid: true,
    });
  });

  test("restores the same key after the subscription recovers", async () => {
    mocks.hasBillingAccess
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const request = new Request(
      "https://quieter.email/api/messages/message-a",
      { headers: { authorization: "Bearer test-key" } }
    );
    await expect(authorizeOrganizationApiKey(request)).resolves.toMatchObject({
      status: 403,
    });
    await expect(authorizeOrganizationApiKey(request)).resolves.toMatchObject({
      organizationId: "team-a",
    });
  });

  test("does not look up billing for an invalid key", async () => {
    mocks.verifyApiKey.mockResolvedValue({ key: null, valid: false });
    await expect(
      authorizeOrganizationApiKey(
        new Request("https://quieter.email/api/send", {
          headers: { authorization: "Bearer test-key" },
        })
      )
    ).resolves.toMatchObject({ status: 401 });
    expect(mocks.hasBillingAccess).not.toHaveBeenCalled();
  });

  test("does not grant access when billing is unavailable", async () => {
    mocks.hasBillingAccess.mockRejectedValue(new Error("Billing unavailable"));
    await expect(
      authorizeOrganizationApiKey(
        new Request("https://quieter.email/api/send", {
          headers: { authorization: "Bearer test-key" },
        })
      )
    ).rejects.toThrow("Billing unavailable");
  });
});

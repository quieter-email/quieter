import { describe, expect, test, vi } from "vite-plus/test";

import { retryMailBroadcast } from "../src/retry-mail-broadcast";

describe("mail broadcast recovery", () => {
  test.each([
    new Error("application failure"),
    Object.assign(new Error("overloaded"), {
      overloaded: true,
      retryable: true,
    }),
  ])("propagates failures that must not be retried", async (failure) => {
    const broadcast = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValue(failure);

    await expect(retryMailBroadcast(broadcast)).rejects.toBe(failure);

    expect(broadcast).toHaveBeenCalledOnce();
  });

  test("stops retrying persistent platform failures", async () => {
    const error = Object.assign(new Error("internal error"), {
      retryable: true,
    });
    const broadcast = vi.fn<() => Promise<Response>>().mockRejectedValue(error);

    await expect(retryMailBroadcast(broadcast)).rejects.toBe(error);

    expect(broadcast.mock.calls.length).toBeGreaterThan(1);
    expect(broadcast.mock.calls.length).toBeLessThan(10);
  });
});

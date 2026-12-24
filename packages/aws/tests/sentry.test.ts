import { reportError } from "@quieter/observability";
import type { init } from "@sentry/node";
import { captureException, flush } from "@sentry/node";
import { describe, expect, test, vi } from "vite-plus/test";

import { withSentry } from "../src/sentry";

vi.mock(import("@quieter/env/server"), async (load) => {
  const { serverEnv } = await load();
  return {
    serverEnv: {
      ...serverEnv,
      NODE_ENV: "test" as const,
      SENTRY_DSN: "fixture",
    },
  };
});
vi.mock(import("@sentry/node"), async (load) => ({
  ...(await load()),
  captureException: vi.fn<typeof captureException>(),
  flush: vi.fn<typeof flush>(),
  init: vi.fn<typeof init>(),
}));

describe("sentry", () => {
  test("awaits the flush on successful ingestion after a scrubbed application error", async () => {
    vi.clearAllMocks();
    const pending = Promise.withResolvers<boolean>();
    vi.mocked(flush).mockReturnValueOnce(pending.promise);
    const completed = vi.fn<() => void>();
    const result = withSentry("receipt", async () => {
      reportError(new Error("private@example.test"), {
        operation: "mail:send",
      });
      await Promise.resolve();
      return 201;
    })().then(completed);
    await vi.waitFor(() => {
      expect(flush).toHaveBeenCalledOnce();
    });
    expect(completed).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      new Error("mail:send")
    );
    pending.resolve(true);
    await result;
    expect(completed).toHaveBeenCalledWith(201);
  });

  test("captures once, flushes and preserves handler rejection", async () => {
    vi.clearAllMocks();
    vi.mocked(flush).mockResolvedValueOnce(true);
    const failure = new Error("private body");
    await expect(
      withSentry("receipt", async () => {
        await Promise.reject(failure);
      })()
    ).rejects.toBe(failure);
    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      new Error("receipt")
    );
    expect(flush).toHaveBeenCalledOnce();
  });
});

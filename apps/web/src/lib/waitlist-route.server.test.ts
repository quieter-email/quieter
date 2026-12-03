import type { getWaitlistSubmissionRateLimit } from "@quieter/orpc/http-rate-limits";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { Route } from "../routes/api/waitlist";

const mocks = vi.hoisted(() => ({
  getWaitlistSubmissionRateLimit:
    vi.fn<typeof getWaitlistSubmissionRateLimit>(),
}));

vi.mock(import("@quieter/orpc/http-rate-limits"), async (importOriginal) => ({
  ...(await importOriginal()),
  getWaitlistSubmissionRateLimit: mocks.getWaitlistSubmissionRateLimit,
}));

const postWaitlist = async (request: Request) => {
  const handlers = Route.options.server?.handlers;
  if (
    handlers === undefined ||
    typeof handlers === "function" ||
    !("POST" in handlers) ||
    typeof handlers.POST !== "function"
  ) {
    throw new Error("Waitlist POST handler is unavailable");
  }
  const response = await handlers.POST({
    context: undefined,
    next: () => {
      throw new Error("Unexpected fallthrough");
    },
    params: {},
    pathname: "/api/waitlist",
    request,
  });
  if (!(response instanceof Response)) {
    throw new TypeError("Waitlist handler did not return a response");
  }
  return response;
};

describe("waitlist request boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getWaitlistSubmissionRateLimit.mockResolvedValue({
      policy: { group: "waitlist", limit: 5, windowMs: 3_600_000 },
      result: {
        allowed: true,
        remaining: 4,
        resetAt: new Date("2026-12-03T12:00:00Z"),
      },
    });
  });

  test("charges the submission budget before reading the form", async () => {
    const bodyRead = vi.fn<() => void>();
    let sent = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyRead();
          if (sent) {
            controller.close();
            return;
          }
          sent = true;
          controller.enqueue(new TextEncoder().encode("email=invalid"));
        },
      },
      { highWaterMark: 0 }
    );
    const init = {
      body,
      duplex: "half",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      method: "POST",
    };

    const response = await postWaitlist(
      new Request("https://quieter.example/api/waitlist", init)
    );

    expect(response.status).toBe(400);
    expect(mocks.getWaitlistSubmissionRateLimit).toHaveBeenCalledOnce();
    expect(bodyRead.mock.invocationCallOrder[0]).toBeDefined();
    expect(
      mocks.getWaitlistSubmissionRateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(bodyRead.mock.invocationCallOrder[0] ?? 0);
  });

  test("rejects an exhausted submission budget without reading the form", async () => {
    mocks.getWaitlistSubmissionRateLimit.mockResolvedValue({
      policy: { group: "waitlist", limit: 5, windowMs: 3_600_000 },
      result: {
        allowed: false,
        remaining: 0,
        resetAt: new Date("2026-12-03T12:00:00Z"),
      },
    });
    const bodyRead = vi.fn<() => void>();
    const cancel = vi.fn<() => void>();
    const body = new ReadableStream<Uint8Array>(
      {
        cancel,
        pull(controller) {
          bodyRead();
          controller.enqueue(new Uint8Array(16_385));
        },
      },
      { highWaterMark: 0 }
    );
    const init = {
      body,
      duplex: "half",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      method: "POST",
    };

    const response = await postWaitlist(
      new Request("https://quieter.example/api/waitlist", init)
    );

    expect(response.status).toBe(429);
    expect(bodyRead).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  test("rejects an oversized streamed form", async () => {
    const cancel = vi.fn<() => void>();
    let chunk = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        cancel,
        pull(controller) {
          controller.enqueue(new Uint8Array(chunk === 0 ? 8192 : 8193));
          chunk += 1;
        },
      },
      { highWaterMark: 0 }
    );
    const init = {
      body,
      duplex: "half",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      method: "POST",
    };

    const response = await postWaitlist(
      new Request("https://quieter.example/api/waitlist", init)
    );

    expect(response.status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(mocks.getWaitlistSubmissionRateLimit).toHaveBeenCalledOnce();
  });
});

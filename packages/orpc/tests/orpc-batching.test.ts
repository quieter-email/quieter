import { os } from "@orpc/server";
import { db } from "@quieter/database/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import { ORPC_BATCH_COUNT_HEADER } from "../src/batching";
import { createOrpcClient } from "../src/client";
import type { OrpcContext } from "../src/context";
import { createOrpcHandler } from "../src/server";

const gates = vi.hoisted(() => ({
  reply: Promise.withResolvers<null>(),
  started: Promise.withResolvers<null>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- Exercise the HTTP transport with a small router that needs no database.
vi.mock("../src/routers/index", () => {
  const procedure = os.$context<OrpcContext>();
  const scoped = procedure.input(z.object({ mailboxId: z.string() }));
  return {
    appRouter: {
      mail: {
        getAttachment: procedure.handler(
          () => new File(["document"], "example.txt")
        ),
        getLabelOrganization: scoped.handler(async ({ input, context }) => {
          if (input.mailboxId === "delayed") {
            gates.started.resolve(null);
            await gates.reply.promise;
          }
          return {
            mailboxId: input.mailboxId,
            session: context.reqHeaders?.get("authorization"),
          };
        }),
        listVerificationCodes: scoped.handler(({ input }) => ({
          mailboxId: input.mailboxId,
        })),
      },
    },
  };
});

const base = "https://quieter.example/api/orpc";

const rateLimitedFetch: typeof fetch = async () =>
  await Promise.resolve(
    new Response("Too many requests. Please try again later.", {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "retry-after": "60",
      },
      status: 429,
    })
  );

const testTransport = (headers?: () => Record<string, string>) => {
  const handler = createOrpcHandler();
  const requests: Request[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    const result = await handler.handle(request, {
      context: { db, headers: request.headers },
      prefix: "/api/orpc",
    });
    return result.response ?? new Response(null, { status: 404 });
  };
  const client = createOrpcClient({ fetch: fetcher, headers, url: base });
  return { client, fetcher, requests };
};

describe("oRPC batching", () => {
  test("shares a request for concurrent JSON calls and sends files separately", async () => {
    const { client, requests } = testTransport();
    const [labels, codes, attachment] = await Promise.all([
      client.mail.getLabelOrganization({ mailboxId: "labels" }),
      client.mail.listVerificationCodes({
        mailboxId: "codes",
        messageIds: ["message"],
      }),
      client.mail.getAttachment({
        attachmentId: "attachment",
        fileName: "example.txt",
        mailboxId: "files",
        messageId: "message",
        mimeType: "text/plain",
      }),
    ]);
    expect(labels).toMatchObject({ mailboxId: "labels" });
    expect(codes).toMatchObject({ mailboxId: "codes" });
    expect(attachment).toBeInstanceOf(File);
    expect(requests.map((request) => request.url)).toHaveLength(2);
    expect(requests.map((request) => request.url)).toContain(
      `${base}/mail/getAttachment`
    );
    expect(
      requests.some(
        (request) => request.headers.get("x-orpc-batch") === "buffered"
      )
    ).toBeTruthy();
  });

  test("cancels one caller without aborting the sibling's HTTP request", async () => {
    const { client, requests } = testTransport();
    const controller = new AbortController();
    const sibling = new AbortController();
    const cancelled = client.mail.getLabelOrganization(
      { mailboxId: "delayed" },
      { signal: controller.signal }
    );
    const other = client.mail.listVerificationCodes(
      { mailboxId: "codes", messageIds: ["message"] },
      { signal: sibling.signal }
    );
    try {
      await gates.started.promise;
      controller.abort();
      await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
      gates.reply.resolve(null);
      await expect(other).resolves.toMatchObject({ mailboxId: "codes" });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.signal.aborted).toBeFalsy();
    } finally {
      gates.reply.resolve(null);
    }
  });

  test("keeps calls with request-specific authorization in separate envelopes", async () => {
    let lastSession = 0;
    const { client, requests } = testTransport(() => ({
      authorization: `Bearer session-${(lastSession += 1)}`,
    }));
    const results = await Promise.all([
      client.mail.getLabelOrganization({ mailboxId: "first" }),
      client.mail.getLabelOrganization({ mailboxId: "second" }),
    ]);
    expect(results).toMatchObject([
      { mailboxId: "first", session: "Bearer session-1" },
      { mailboxId: "second", session: "Bearer session-2" },
    ]);
    expect(requests).toHaveLength(2);
  });

  test("uses only envelope authorization and denies unsupported batch procedures", async () => {
    const { fetcher } = testTransport();
    const response = await fetcher(`${base}/__batch__`, {
      body: JSON.stringify([
        {
          body: { json: { mailboxId: "labels" } },
          headers: { authorization: "Bearer inner-session" },
          url: `${base}/mail/getLabelOrganization`,
        },
        { body: { json: {} }, url: `${base}/mail/getAttachment` },
      ]),
      headers: {
        [ORPC_BATCH_COUNT_HEADER]: "2",
        authorization: "Bearer outer-session",
        "content-type": "application/json",
        "x-orpc-batch": "buffered",
      },
      method: "POST",
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const results: unknown = await response.json();
    expect(results).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: {
            json: { mailboxId: "labels", session: "Bearer outer-session" },
          },
        }),
        expect.objectContaining({ status: 404 }),
      ])
    );
  });

  test("rejects a batch whose declared count does not cover its operations", async () => {
    const { fetcher } = testTransport();
    const response = await fetcher(`${base}/__batch__`, {
      body: JSON.stringify([
        {
          body: { json: { mailboxId: "labels" } },
          url: `${base}/mail/getLabelOrganization`,
        },
        {
          body: { json: { mailboxId: "codes" } },
          url: `${base}/mail/listVerificationCodes`,
        },
      ]),
      headers: {
        [ORPC_BATCH_COUNT_HEADER]: "1",
        "content-type": "application/json",
        "x-orpc-batch": "buffered",
      },
      method: "POST",
    });
    expect(response.status).toBe(400);
  });

  test("preserves outer HTTP 429 status across batched calls", async () => {
    const client = createOrpcClient({ fetch: rateLimitedFetch, url: base });
    const [first, second] = await Promise.allSettled([
      client.mail.getLabelOrganization({ mailboxId: "labels" }),
      client.mail.listVerificationCodes({
        mailboxId: "codes",
        messageIds: ["message"],
      }),
    ]);
    expect(first).toMatchObject({
      reason: { status: 429 },
      status: "rejected",
    });
    expect(second).toMatchObject({
      reason: { status: 429 },
      status: "rejected",
    });
  });
});

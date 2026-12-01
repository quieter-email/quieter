import type { MessageListItem } from "@quieter/mail/messages";
import { describe, expect, test, vi } from "vite-plus/test";

import {
  getMessageWithDetails,
  listMessagesForAgent,
  listMessagesWithDetails,
  getGmailMessageMetadata,
  getGmailProfile,
  getMailboxSyncDelta,
  getGmailMessageThreadAssociations,
  getGmailConversationListRows,
  getGmailCaptureMetadata,
  getThreadWithDetails,
  mutateGmailMessage,
  mutateGmailThread,
  listGmailAddedMessageHistoryPage,
  isGmailRateLimitedError,
} from "../src/service";

const createIdentifiedBatchResponse = (
  boundary: string,
  parts: readonly {
    body: unknown;
    contentId: string;
    headers?: Record<string, string>;
    status?: number;
  }[]
) =>
  [
    ...parts.map(({ body, contentId, headers = {}, status = 200 }) =>
      [
        `--${boundary}`,
        "Content-Type: application/http",
        `Content-ID: <response-${contentId}>`,
        "",
        `HTTP/1.1 ${status} ${status === 200 ? "OK" : "Service Unavailable"}`,
        "Content-Type: application/json",
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        "",
        JSON.stringify(body),
      ].join("\r\n")
    ),
    `--${boundary}--`,
    "",
  ].join("\r\n");

const getRequestBody = (body: BodyInit | null | undefined) =>
  typeof body === "string" ? body : "";

const getRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
};

const resolveJson = async (body: unknown, init?: ResponseInit) =>
  await Promise.resolve(Response.json(body, init));

const resolveResponse = async (response: Response) =>
  await Promise.resolve(response);

const setFetch = (
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
) => {
  Reflect.set(globalThis, "fetch", fetch);
};

describe("bounded conversation work", () => {
  test("rejects a growing thread before body hydration and capture callbacks", async () => {
    const originalFetch = globalThis.fetch;
    const capture = vi.fn<() => void>();
    setFetch(
      async () =>
        await resolveJson({
          id: "conversation",
          messages: Array.from({ length: 3 }, (_, index) => ({
            id: `message-${index}`,
            payload: {
              body: { attachmentId: `body-${index}`, size: 100 },
              mimeType: "text/plain",
            },
            threadId: "conversation",
          })),
        })
    );
    try {
      await expect(
        getThreadWithDetails(
          "fixture-token",
          "conversation",
          undefined,
          capture,
          2
        )
      ).rejects.toMatchObject({ status: 413 });
      expect(capture).not.toHaveBeenCalled();
    } finally {
      Reflect.set(globalThis, "fetch", originalFetch);
    }
  });

  test("passes cancellation through the native eligibility read", async () => {
    const originalFetch = globalThis.fetch;
    const controller = new AbortController();
    setFetch(async (_input, init) => {
      await Promise.resolve();
      controller.abort();
      init?.signal?.throwIfAborted();
      return Response.json({
        historyId: "2",
        id: "message",
        labelIds: ["INBOX"],
      });
    });
    try {
      await expect(
        getGmailCaptureMetadata("fixture-token", "message", controller.signal)
      ).rejects.toBeInstanceOf(Error);
    } finally {
      Reflect.set(globalThis, "fetch", originalFetch);
    }
  });
});

describe(getMailboxSyncDelta, () => {
  test("reconciles the Done conversation list when a new Inbox reply arrives", async () => {
    const originalFetch = globalThis.fetch;
    setFetch(async (input) => {
      const url = getRequestUrl(input);
      if (url.includes("/history?")) {
        return await resolveJson({
          history: [
            {
              messagesAdded: [
                {
                  message: {
                    id: "new-reply",
                    threadId: "handled-conversation",
                  },
                },
              ],
            },
          ],
          historyId: "20",
        });
      }
      throw new Error(
        "Done membership must refresh through the canonical thread list."
      );
    });
    try {
      const delta = await getMailboxSyncDelta("fixture-token", {
        mailbox: "done",
        startHistoryId: "10",
      });
      expect(delta).toMatchObject({
        hasChanges: true,
        requiresFullRefresh: true,
      });
      expect(delta.updatedMessages).toHaveLength(0);
    } finally {
      Reflect.set(globalThis, "fetch", originalFetch);
    }
  });

  test("retains complete thread metadata when a changed unread message has an Inbox sibling", async () => {
    const originalFetch = globalThis.fetch;
    const changedMessage = {
      id: "latest",
      labelIds: ["UNREAD"],
      threadId: "conversation",
    };
    setFetch(async (input, init) => {
      const url = getRequestUrl(input);
      const body = getRequestBody(init?.body);
      if (url.includes("/history?")) {
        return await resolveJson({
          history: [{ messagesAdded: [{ message: changedMessage }] }],
          historyId: "20",
        });
      }
      if (body.includes("/messages/latest")) {
        return await resolveResponse(
          new Response(
            createIdentifiedBatchResponse("metadata", [
              { body: changedMessage, contentId: "message-0" },
            ]),
            {
              headers: { "content-type": "multipart/mixed; boundary=metadata" },
            }
          )
        );
      }
      if (body.includes("/threads/conversation")) {
        return await resolveResponse(
          new Response(
            createIdentifiedBatchResponse("thread_metadata", [
              {
                body: {
                  id: "conversation",
                  messages: [
                    changedMessage,
                    {
                      id: "new-inbox-reply",
                      labelIds: ["INBOX"],
                      threadId: "conversation",
                    },
                    {
                      id: "earlier",
                      labelIds: ["SENT"],
                      payload: {
                        parts: [
                          {
                            body: { attachmentId: "invoice", size: 1200 },
                            filename: "invoice.pdf",
                            mimeType: "application/pdf",
                          },
                        ],
                      },
                      threadId: "conversation",
                    },
                    {
                      id: "draft",
                      labelIds: ["DRAFT"],
                      payload: {
                        body: { attachmentId: "unfinished", size: 600 },
                        filename: "unfinished.txt",
                        mimeType: "text/plain",
                      },
                      threadId: "conversation",
                    },
                  ],
                },
                contentId: "thread-0",
              },
            ]),
            {
              headers: {
                "content-type": "multipart/mixed; boundary=thread_metadata",
              },
            }
          )
        );
      }
      throw new Error(`Unexpected Gmail request: ${url}`);
    });
    try {
      const delta = await getMailboxSyncDelta("access-token", {
        mailbox: "unread",
        startHistoryId: "10",
      });
      const [updated] = delta.updatedMessages;
      expect(updated?.threadAttachmentNames).toContain("invoice.pdf");
      expect(updated?.threadAttachmentNames).not.toContain("unfinished.txt");
      expect(updated?.threadAttachmentCount).toBe(1);
      expect(updated?.threadMessageCount).toBe(3);
      expect(updated?.threadInboxIncomingMessageIds).toContain(
        "new-inbox-reply"
      );
      expect(updated?.threadInboxIncomingMessageIds).not.toContain("latest");
      expect(updated?.threadLabelIds).toContain("INBOX");
      expect(updated?.threadLabelIds).toContain("SENT");
      expect(updated?.labelIds).not.toContain("INBOX");
      expect(updated?.attachments).toBeUndefined();
    } finally {
      setFetch(originalFetch);
    }
  });

  test("preserves affected conversations when replies fall outside the active folder or messages are deleted", async () => {
    const originalFetch = globalThis.fetch;
    setFetch(async (input) => {
      if (getRequestUrl(input).includes("/history?")) {
        return await resolveJson({
          history: [
            {
              messagesAdded: [
                { message: { id: "reply", threadId: "conversation" } },
              ],
              messagesDeleted: [
                { message: { id: "deleted", threadId: "other-conversation" } },
              ],
            },
          ],
          historyId: "20",
        });
      }
      return await resolveResponse(
        new Response(
          createIdentifiedBatchResponse("metadata", [
            {
              body: {
                id: "reply",
                labelIds: ["INBOX"],
                threadId: "conversation",
              },
              contentId: "message-0",
            },
          ]),
          { headers: { "content-type": "multipart/mixed; boundary=metadata" } }
        )
      );
    });
    try {
      const delta = await getMailboxSyncDelta("access-token", {
        mailbox: "sent",
        startHistoryId: "10",
      });
      expect(delta.updatedMessages).toHaveLength(0);
      expect(delta.refreshThreadIds).toContain("conversation");
      expect(delta.refreshThreadIds).toContain("other-conversation");
      expect(delta.removedMessageIds).toContain("deleted");
    } finally {
      setFetch(originalFetch);
    }
  });
});

describe(getGmailProfile, () => {
  test("preserves a provider's HTTP-date retry deadline", async () => {
    const deadline = new Date(Date.now() + 60_000).toUTCString();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          error: {
            message: "Mailbox is temporarily busy.",
            status: "RESOURCE_EXHAUSTED",
          },
        },
        { headers: { "Retry-After": deadline }, status: 429 }
      )
    );
    const started = Date.now();
    try {
      const failure = await getGmailProfile("token").catch(
        (error: unknown) => error
      );
      expect(isGmailRateLimitedError(failure)).toBeTruthy();
      if (!isGmailRateLimitedError(failure)) {
        throw new Error("Missing rate-limit error.");
      }
      const retryAt = started + (failure.retryAfterMs ?? 0);
      expect(retryAt).toBeGreaterThan(Date.now());
      expect(retryAt).toBeLessThanOrEqual(Date.parse(deadline));
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe(getGmailMessageThreadAssociations, () => {
  test.each(["single", "batch"])(
    "returns a long %s retry deadline without waiting inside the request",
    async (resource) => {
      const controller = new AbortController();
      const delaySeconds = 60 * 60;
      const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
        async () =>
          await resolveResponse(
            resource === "single"
              ? Response.json(
                  { error: { message: "Mailbox is temporarily busy." } },
                  {
                    headers: { "Retry-After": String(delaySeconds) },
                    status: 429,
                  }
                )
              : new Response(
                  createIdentifiedBatchResponse("metadata", [
                    {
                      body: {
                        error: { message: "Mailbox is temporarily busy." },
                      },
                      contentId: "message-0",
                      headers: { "Retry-After": String(delaySeconds) },
                      status: 429,
                    },
                  ]),
                  {
                    headers: {
                      "content-type": "multipart/mixed; boundary=metadata",
                    },
                  }
                )
          )
      );
      vi.useFakeTimers();
      let settled = false;
      const pending = (async () => {
        try {
          await (resource === "single"
            ? getGmailMessageMetadata("token", "a", controller.signal)
            : getGmailMessageThreadAssociations(
                "token",
                ["a"],
                controller.signal
              ));
          return null;
        } catch (error) {
          return error;
        } finally {
          settled = true;
        }
      })();
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).toBeTruthy();
        await expect(pending).resolves.toMatchObject({
          retryAfterMs: delaySeconds * 1000,
          status: 429,
        });
        expect(fetchMock).toHaveBeenCalledOnce();
      } finally {
        controller.abort();
        await pending;
        vi.useRealTimers();
        fetchMock.mockRestore();
      }
    }
  );

  test("preserves structured throttling metadata from a failed batch request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        createIdentifiedBatchResponse("metadata", [
          {
            body: {
              error: {
                errors: [{ reason: "userRateLimitExceeded" }],
                message: "Mailbox requests are temporarily limited.",
                status: "RESOURCE_EXHAUSTED",
              },
            },
            contentId: "message-0",
            headers: { "Retry-After": "7" },
            status: 403,
          },
        ]),
        { headers: { "content-type": "multipart/mixed; boundary=metadata" } }
      )
    );
    try {
      const failure = await getGmailMessageThreadAssociations("token", [
        "a",
      ]).catch((error: unknown) => error);
      expect(isGmailRateLimitedError(failure)).toBeTruthy();
      expect(failure).toMatchObject({
        googleStatus: "RESOURCE_EXHAUSTED",
        retryAfterMs: 7000,
        status: 403,
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  test("finishes each metadata batch before dispatching more requests", async () => {
    const ids = Array.from({ length: 70 }, (_, index) => `message-${index}`);
    let active = 0;
    let overlapping = false;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        active += 1;
        overlapping ||= active > 1;
        const requestedIds = [
          ...getRequestBody(init?.body).matchAll(
            /GET \/gmail\/v1\/users\/me\/messages\/(?<id>[^?]+)\?/gu
          ),
        ].map((match) => match.groups?.id ?? "");
        await Promise.resolve();
        active -= 1;
        return new Response(
          createIdentifiedBatchResponse(
            "metadata",
            requestedIds.map((id, index) => ({
              body: { id, threadId: `thread-${id}` },
              contentId: `message-${index}`,
            }))
          ),
          { headers: { "content-type": "multipart/mixed; boundary=metadata" } }
        );
      });
    try {
      const associations = await getGmailMessageThreadAssociations(
        "token",
        ids
      );
      expect(associations.map((item) => item.id)).toStrictEqual(ids);
      expect(overlapping).toBeFalsy();
    } finally {
      fetchMock.mockRestore();
    }
  });

  test("matches reordered responses and retries only transient failures, omitting missing messages", async () => {
    const originalFetch = globalThis.fetch;
    const requests: string[] = [];
    setFetch(async (_input, init) => {
      requests.push(getRequestBody(init?.body));
      return await resolveResponse(
        new Response(
          createIdentifiedBatchResponse(
            "metadata",
            requests.length === 1
              ? [
                  { body: {}, contentId: "message-2", status: 404 },
                  {
                    body: { id: "b", threadId: "thread-b" },
                    contentId: "message-1",
                  },
                  { body: {}, contentId: "message-0", status: 503 },
                ]
              : [
                  {
                    body: { id: "a", threadId: "thread-a" },
                    contentId: "message-0",
                  },
                ]
          ),
          { headers: { "content-type": "multipart/mixed; boundary=metadata" } }
        )
      );
    });
    try {
      await expect(
        getGmailMessageThreadAssociations("token", ["a", "b", "missing"])
      ).resolves.toStrictEqual([
        { id: "a", threadId: "thread-a" },
        { id: "b", threadId: "thread-b" },
      ]);
      expect(requests).toHaveLength(2);
      expect(requests[1]).toContain("/messages/a?");
      expect(requests[1]).not.toContain("/messages/b?");
      expect(requests[1]).not.toContain("/messages/missing?");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("cancels during backoff without sending another request", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          createIdentifiedBatchResponse("metadata", [
            { body: {}, contentId: "message-0", status: 429 },
          ]),
          { headers: { "content-type": "multipart/mixed; boundary=metadata" } }
        )
      );
    vi.useFakeTimers();
    try {
      const pending = getGmailMessageThreadAssociations(
        "token",
        ["a"],
        controller.signal
      );
      // oxlint-disable-next-line vitest/valid-expect -- Attach before aborting; awaited below to avoid an unhandled rejection.
      const rejected = expect(pending).rejects.toMatchObject({
        name: "AbortError",
      });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await rejected;
      await vi.runAllTimersAsync();
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      fetchMock.mockRestore();
    }
  });
});

describe("Gmail metadata mutations", () => {
  test("keeps single-message and whole-thread scope and returns every message's metadata", async () => {
    const originalFetch = globalThis.fetch;
    const requests: { path: string; body: string }[] = [];
    setFetch(async (input, init) => {
      const path = new URL(getRequestUrl(input)).pathname;
      requests.push({ body: getRequestBody(init?.body), path });
      return await resolveJson(
        path.includes("/threads/")
          ? {
              historyId: "12",
              id: "thread/a",
              messages: [
                { historyId: "11", id: "a", labelIds: ["INBOX"] },
                {
                  historyId: "12",
                  id: "unloaded",
                  labelIds: ["INBOX", "UNREAD"],
                },
              ],
            }
          : { historyId: "11", id: "a", labelIds: ["INBOX"] }
      );
    });
    try {
      await expect(
        mutateGmailMessage("token", "a", { removeLabelIds: ["UNREAD"] })
      ).resolves.toMatchObject({
        id: "a",
        isUnread: false,
        labelIds: ["INBOX"],
      });
      await expect(
        mutateGmailThread("token", "thread/a", "untrash")
      ).resolves.toMatchObject({
        messages: [
          { id: "a", isUnread: false, labelIds: ["INBOX"] },
          { id: "unloaded", isUnread: true, labelIds: ["INBOX", "UNREAD"] },
        ],
        threadId: "thread/a",
      });
      expect(requests).toStrictEqual([
        {
          body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
          path: "/gmail/v1/users/me/messages/a/modify",
        },
        { body: "", path: "/gmail/v1/users/me/threads/thread%2Fa/untrash" },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Gmail watch and history", () => {
  test("returns a resumable cursor for a paginated added-message history page", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";

    setFetch(async (input) => {
      requestedUrl = getRequestUrl(input);
      return await resolveJson({
        history: [
          {
            id: "101",
            messagesAdded: [
              { message: { id: "message-1", threadId: "thread-1" } },
            ],
          },
          {
            id: "105",
            messagesAdded: [
              { message: { id: "message-1", threadId: "thread-1" } },
              { message: { id: "message-2", threadId: "thread-2" } },
            ],
          },
        ],
        historyId: "110",
        nextPageToken: "next",
      });
    });

    try {
      await expect(
        listGmailAddedMessageHistoryPage("token", {
          pageToken: "page",
          startHistoryId: "100",
        })
      ).resolves.toStrictEqual({
        hasMore: true,
        historyExpired: false,
        historyId: "110",
        messageIds: ["message-1", "message-2"],
        nextPageToken: "next",
      });
      expect(new URL(requestedUrl).searchParams.get("pageToken")).toBe("page");
      expect(new URL(requestedUrl).searchParams.get("startHistoryId")).toBe(
        "100"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("marks an expired Gmail history cursor for recovery", async () => {
    const originalFetch = globalThis.fetch;

    setFetch(
      async () =>
        await resolveJson(
          {
            error: {
              code: 404,
              message: "Requested entity was not found.",
              status: "NOT_FOUND",
            },
          },
          { status: 404 }
        )
    );

    try {
      await expect(
        listGmailAddedMessageHistoryPage("token", {
          startHistoryId: "expired",
        })
      ).resolves.toStrictEqual({
        hasMore: false,
        historyExpired: true,
        historyId: "expired",
        messageIds: [],
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("OTP sending and extraction", () => {
  test.each(["valid", "duplicate", "nested"] as const)(
    "loads top-level OTP metadata only, %s",
    async (kind) => {
      const header = {
        name: "OTP-Token",
        value: '"123456"; origin="https://example.com"',
      };
      const headersByKind = {
        duplicate: [header, { ...header, name: "otp-token" }],
        nested: [],
        valid: [header],
      };
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => {
          await Promise.resolve();
          return Response.json({
            id: "otp-message",
            payload: {
              headers: headersByKind[kind],
              mimeType: "text/plain",
              parts: [{ headers: [header], mimeType: "text/plain" }],
            },
            threadId: "otp-thread",
          });
        });
      try {
        const message = await getMessageWithDetails(
          "test-token",
          "otp-message"
        );
        expect(message.otpToken).toStrictEqual(
          kind === "valid"
            ? { code: "123456", origin: "https://example.com" }
            : undefined
        );
      } finally {
        fetchMock.mockRestore();
      }
    }
  );
});

describe("Done conversation pagination", () => {
  test.each([
    { list: listMessagesWithDetails, name: "mailbox list" },
    { list: listMessagesForAgent, name: "agent search" },
  ])(
    "$name reaches handled mail after consecutive reopened pages",
    async ({ list }) => {
      const originalFetch = globalThis.fetch;
      const pages = new Map([
        ["", { id: "reopened-first", next: "second" }],
        ["second", { id: "reopened-second", next: "third" }],
        ["third", { id: "handled", next: undefined }],
      ]);
      setFetch(async (input, init) => {
        const url = new URL(getRequestUrl(input));
        if (
          url.pathname.endsWith("/threads") ||
          url.pathname.endsWith("/messages")
        ) {
          const page = pages.get(url.searchParams.get("pageToken") ?? "");
          if (!page) {
            throw new Error("Unexpected fixture page.");
          }
          return await resolveJson({
            messages: [{ id: `${page.id}-old`, threadId: page.id }],
            nextPageToken: page.next,
            threads: [{ id: page.id }],
          });
        }
        const body = getRequestBody(init?.body);
        const id = ["reopened-first", "reopened-second", "handled"].find(
          (candidate) =>
            body.includes(`/threads/${candidate}`) ||
            body.includes(`/messages/${candidate}-old`)
        );
        if (id) {
          const messages: MessageListItem[] = [
            { id: `${id}-old`, internalDate: "1", labelIds: [], threadId: id },
          ];
          if (id !== "handled") {
            messages.push({
              id: `${id}-reply`,
              internalDate: "2",
              labelIds: ["INBOX"],
              threadId: id,
            });
          }
          return await resolveResponse(
            new Response(
              createIdentifiedBatchResponse("threads", [
                {
                  body: body.includes(`/messages/${id}-old`)
                    ? messages[0]
                    : { historyId: "30", id, messages },
                  contentId: body.includes(`/messages/${id}-old`)
                    ? "message-0"
                    : "thread-0",
                },
              ]),
              {
                headers: {
                  "Content-Type": "multipart/mixed; boundary=threads",
                },
              }
            )
          );
        }
        throw new Error("Unexpected provider request.");
      });
      try {
        const page = await list("fixture-token", {
          mailbox: "done",
        });
        expect(page.messages).toContainEqual(
          expect.objectContaining({ id: "handled-old", threadId: "handled" })
        );
        expect(page.nextPageToken).toBeUndefined();
      } finally {
        Reflect.set(globalThis, "fetch", originalFetch);
      }
    }
  );
});

describe("Later canonical source projection", () => {
  test("hydrates pending Inbox mail with the same complete thread projection as native search", async () => {
    const originalFetch = globalThis.fetch;
    const thread = {
      historyId: "42",
      id: "billing-thread",
      messages: [
        {
          id: "handled",
          internalDate: "1",
          labelIds: [],
          threadId: "billing-thread",
        },
        {
          id: "incoming",
          internalDate: "2",
          labelIds: ["INBOX", "UNREAD", "custom"],
          payload: {
            headers: [{ name: "Subject", value: "Invoice review" }],
            parts: [
              {
                body: { attachmentId: "invoice", size: 12 },
                filename: "invoice.pdf",
                mimeType: "application/pdf",
              },
            ],
          },
          threadId: "billing-thread",
        },
        {
          id: "sent",
          internalDate: "3",
          labelIds: ["SENT"],
          payload: {
            parts: [
              {
                body: { attachmentId: "receipt", size: 14 },
                filename: "receipt.pdf",
                mimeType: "application/pdf",
              },
            ],
          },
          threadId: "billing-thread",
        },
        {
          id: "draft",
          internalDate: "4",
          labelIds: ["DRAFT"],
          threadId: "billing-thread",
        },
      ],
    };
    setFetch(async (input) => {
      const url = new URL(getRequestUrl(input));
      if (url.pathname.endsWith("/messages")) {
        return await resolveJson({
          messages: [{ id: "incoming", threadId: thread.id }],
        });
      }
      return await resolveResponse(
        new Response(
          createIdentifiedBatchResponse("later", [
            { body: thread, contentId: "thread-0" },
          ]),
          {
            headers: { "Content-Type": "multipart/mixed; boundary=later" },
          }
        )
      );
    });
    try {
      const explicit = await getGmailConversationListRows("token", [thread.id]);
      const searched = await listMessagesWithDetails("token", {
        mailbox: "later",
        query: "invoice",
      });
      for (const page of [explicit, searched]) {
        const message = page.messages.find((item) => item.id === "incoming");
        expect(message).toMatchObject({
          id: "incoming",
          isUnread: true,
          threadAttachmentCount: 2,
          threadMessageCount: 3,
        });
        expect(message?.threadInboxIncomingMessageIds).toContain("incoming");
        expect(message?.threadAttachmentNames).toContain("invoice.pdf");
        expect(message?.threadAttachmentNames).toContain("receipt.pdf");
      }
    } finally {
      Reflect.set(globalThis, "fetch", originalFetch);
    }
  });

  test("keeps native search acquisition and supplies Inbox sibling state to the server visibility owner", async () => {
    const originalFetch = globalThis.fetch;
    let inboxIncoming = true;
    const message = {
      id: "handled",
      internalDate: "1",
      labelIds: [],
      threadId: "thread",
    };
    setFetch(async (input, init) => {
      const url = new URL(getRequestUrl(input));
      if (url.pathname.endsWith("/messages")) {
        const query = url.searchParams.get("q") ?? "";
        return await resolveJson({
          messages: query.includes("from:billing@example.test")
            ? [{ id: message.id, threadId: message.threadId }]
            : [],
        });
      }
      const body = getRequestBody(init?.body);
      const isThread = body.includes("/threads/thread");
      return await resolveResponse(
        new Response(
          createIdentifiedBatchResponse("later", [
            {
              body: isThread
                ? {
                    historyId: "42",
                    id: "thread",
                    messages: [
                      message,
                      {
                        id: "reply",
                        labelIds: inboxIncoming ? ["INBOX"] : ["INBOX", "SENT"],
                        threadId: "thread",
                      },
                    ],
                  }
                : message,
              contentId: isThread ? "thread-0" : "message-0",
            },
          ]),
          { headers: { "Content-Type": "multipart/mixed; boundary=later" } }
        )
      );
    });
    try {
      const result = await listMessagesForAgent("token", {
        mailbox: "later",
        query: "from:billing@example.test",
      });
      const handled = result.messages.find((item) => item.id === "handled");
      expect(handled?.threadLabelIds).toContain("INBOX");
      expect(handled?.threadInboxIncomingMessageIds).toContain("reply");
      inboxIncoming = false;
      const sentOnlyInbox = await getGmailConversationListRows("token", [
        "thread",
      ]);
      const incoming = sentOnlyInbox.messages.find(
        (item) => item.id === "handled"
      );
      expect(incoming?.threadLabelIds).toContain("INBOX");
      expect(incoming?.threadInboxIncomingMessageIds).not.toContain("reply");
    } finally {
      Reflect.set(globalThis, "fetch", originalFetch);
    }
  });
});

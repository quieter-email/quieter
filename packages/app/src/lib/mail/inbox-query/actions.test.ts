import type {
  MailboxCategory,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import {
  disposeMailMutations,
  updateMailQueryFromServer,
} from "@quieter/app/lib/mail-mutations";
import {
  applyBulkChangesInMailbox,
  applySnoozeInMailbox,
  updateMessageInMailbox,
  updateThreadInMailbox,
} from "@quieter/app/lib/mail/inbox-query/actions";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import {
  getMessagesQueryKey,
  getRetainedConversationQueryKey,
} from "@quieter/app/lib/mail/inbox-query/keys";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query";
import { getGmailUnreadCountsQueryKey } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import type { MailCommand } from "@quieter/mail/data-plane";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

// oxlint-disable-next-line vitest/prefer-import-in-mock -- Only mail mutation contracts are needed.
vi.mock("@quieter/app/lib/orpc", () => ({
  rpc: {
    mail: {
      applyChanges: vi.fn<typeof rpc.mail.applyChanges>(),
      applySnooze: vi.fn<typeof rpc.mail.applySnooze>(),
      markMessageAsRead: vi.fn<typeof rpc.mail.markMessageAsRead>(),
      markMessageAsUnread: vi.fn<typeof rpc.mail.markMessageAsUnread>(),
      markThreadAsRead: vi.fn<typeof rpc.mail.markThreadAsRead>(),
      markThreadAsUnread: vi.fn<typeof rpc.mail.markThreadAsUnread>(),
      moveMessageToTrash: vi.fn<typeof rpc.mail.moveMessageToTrash>(),
      moveThreadToTrash: vi.fn<typeof rpc.mail.moveThreadToTrash>(),
      untrashMessage: vi.fn<typeof rpc.mail.untrashMessage>(),
      untrashThread: vi.fn<typeof rpc.mail.untrashThread>(),
      updateMessageLabels: vi.fn<typeof rpc.mail.updateMessageLabels>(),
      updateThreadLabels: vi.fn<typeof rpc.mail.updateThreadLabels>(),
    },
  },
}));

const setup = () => {
  const queryClient = new QueryClient();
  const messages: MessageListItem[] = ["a", "b"].map((id) => ({
    bodyHtml: `<p>${id}</p>`,
    id,
    isUnread: true,
    labelIds: ["INBOX", "UNREAD"],
    threadId: "thread",
  }));
  const inboxKey = getMessagesQueryKey("mailbox", "inbox");
  const unreadKey = getMessagesQueryKey("mailbox", "unread");
  const otherMailboxKey = getMessagesQueryKey("other-mailbox", "inbox");
  const threadKey = getThreadQueryKey("mailbox", "thread");
  for (const key of [inboxKey, unreadKey, otherMailboxKey]) {
    queryClient.setQueryData<MessagesQueryData>(key, {
      pageParams: [undefined],
      pages: [{ messages }],
    });
  }
  queryClient.setQueryData<ThreadMessagesResult>(threadKey, {
    messages,
    threadId: "thread",
  });
  return {
    inboxKey,
    messages,
    otherMailboxKey,
    queryClient,
    threadKey,
    unreadKey,
  };
};

describe("mail metadata cache updates", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  test.each([
    {
      command: { kind: "set-read", read: true },
      destination: "inbox",
      source: "unread",
    },
    {
      command: { destination: "trash", kind: "move" },
      destination: "trash",
      source: "inbox",
    },
    {
      command: { destination: "spam", kind: "move" },
      destination: "spam",
      source: "inbox",
    },
  ] satisfies {
    command: MailCommand;
    source: MailboxCategory;
    destination: MailboxCategory;
  }[])(
    "bulk $command reconciles folder membership and restores failed targets without list refetches",
    async ({ command, source, destination }) => {
      const queryClient = new QueryClient();
      const messages = ["a", "b"].map((id) => ({
        bodyHtml: `<p>${id}</p>`,
        id,
        isUnread: true,
        labelIds: ["INBOX", "UNREAD"],
        threadId: id,
      }));
      const sourceKey = getMessagesQueryKey("mailbox", source);
      const destinationKey = getMessagesQueryKey("mailbox", destination);
      const sourceData = { pageParams: [undefined], pages: [{ messages }] };
      queryClient.setQueryData(sourceKey, sourceData);
      queryClient.setQueryData(destinationKey, {
        pageParams: [undefined],
        pages: [{ messages: [] }],
      });
      const threadKey = getThreadQueryKey("mailbox", "a");
      queryClient.setQueryData(threadKey, {
        messages: [messages[0]],
        threadId: "a",
      });
      const fetchMessages = vi
        .fn<() => MessagesQueryData>()
        .mockReturnValue(sourceData);
      const list = new QueryObserver(queryClient, {
        queryFn: fetchMessages,
        queryKey: sourceKey,
        staleTime: Infinity,
      });
      const unsubscribe = list.subscribe(() => {});
      vi.mocked(rpc.mail.applyChanges).mockResolvedValue({
        targets: [
          { status: "applied", threadId: "a" },
          { status: "failed", threadId: "b" },
        ],
      });
      await applyBulkChangesInMailbox(
        queryClient,
        "mailbox",
        messages.map((item) => ({
          messageIds: [item.id],
          threadId: item.threadId,
        })),
        command
      );
      const remainingIds = list
        .getCurrentResult()
        .data?.pages[0].messages.map((item) => item.id);
      expect(remainingIds).not.toContain("a");
      expect(remainingIds).toContain("b");
      expect(
        queryClient
          .getQueryData<MessagesQueryData>(destinationKey)
          ?.pages[0].messages.map((item) => item.id)
      ).toContain("a");
      expect(
        queryClient.getQueryData<ThreadMessagesResult>(threadKey)?.messages[0]
          .bodyHtml
      ).toContain("a");
      expect(fetchMessages).not.toHaveBeenCalled();
      unsubscribe();
      queryClient.clear();
    }
  );

  test("reading a handled conversation keeps its Done row and loaded message body", async () => {
    const queryClient = new QueryClient();
    const doneKey = getMessagesQueryKey("mailbox", "done");
    const message: MessageListItem = {
      bodyHtml: "<p>Retained history</p>",
      id: "handled",
      isUnread: true,
      labelIds: ["UNREAD"],
      threadId: "conversation",
    };
    queryClient.setQueryData<MessagesQueryData>(doneKey, {
      pageParams: [undefined],
      pages: [{ messages: [message] }],
    });
    vi.mocked(rpc.mail.markMessageAsRead).mockResolvedValue({
      id: "handled",
      isUnread: false,
      labelIds: [],
    });
    await updateMessageInMailbox(
      {
        mailbox: "done",
        mailboxId: "mailbox",
        messageId: "handled",
        queryClient,
        searchQuery: undefined,
      },
      "read"
    );
    expect(
      queryClient.getQueryData<MessagesQueryData>(doneKey)?.pages[0].messages
    ).toContainEqual(
      expect.objectContaining({
        bodyHtml: "<p>Retained history</p>",
        id: "handled",
        isUnread: false,
      })
    );
    queryClient.clear();
  });

  test.each([
    { source: "later", status: "active" },
    { source: "done", status: "failed" },
  ] as const)(
    "reading a $status Snooze preserves its source-owned $source membership",
    async ({ source, status }) => {
      const queryClient = new QueryClient();
      const message: MessageListItem = {
        bodyHtml: "<p>Retained snoozed history</p>",
        id: "snoozed",
        isUnread: true,
        labelIds: ["UNREAD"],
        snooze: {
          id: crypto.randomUUID(),
          mailboxId: "mailbox",
          returnAt: new Date(Date.now() + 86_400_000).toISOString(),
          status,
          threadId: "conversation",
          timeZone: "UTC",
          version: 1,
        },
        threadId: "conversation",
      };
      for (const mailbox of ["done", "later"] as const) {
        queryClient.setQueryData<MessagesQueryData>(
          getMessagesQueryKey("mailbox", mailbox),
          {
            pageParams: [undefined],
            pages: [{ messages: mailbox === source ? [message] : [] }],
          }
        );
      }
      vi.mocked(rpc.mail.markMessageAsRead).mockResolvedValue({
        id: message.id,
        isUnread: false,
        labelIds: [],
      });
      await updateMessageInMailbox(
        {
          mailbox: source,
          mailboxId: "mailbox",
          messageId: message.id,
          queryClient,
          searchQuery: undefined,
        },
        "read"
      );
      const updated = queryClient.getQueryData<MessagesQueryData>(
        getMessagesQueryKey("mailbox", source)
      );
      const updatedMessage = updated?.pages[0].messages.find(
        (item) => item.id === message.id
      );
      expect(updatedMessage).toMatchObject({
        bodyHtml: "<p>Retained snoozed history</p>",
        id: message.id,
        isUnread: false,
        snooze: { status },
      });
      const otherMailbox = source === "later" ? "done" : "later";
      expect(
        queryClient.getQueryData<MessagesQueryData>(
          getMessagesQueryKey("mailbox", otherMailbox)
        )?.pages[0].messages
      ).toHaveLength(0);
      queryClient.clear();
    }
  );

  test("reading one message updates unread views, retains loaded bodies and leaves its sibling and other mailbox alone", async () => {
    const {
      queryClient,
      inboxKey,
      unreadKey,
      otherMailboxKey,
      threadKey,
      messages,
    } = setup();
    vi.mocked(rpc.mail.markMessageAsRead).mockResolvedValue({
      id: "a",
      isUnread: false,
      labelIds: ["INBOX", "server-label"],
    });
    const fetchInbox = vi.fn<() => MessagesQueryData>().mockReturnValue({
      pageParams: [undefined],
      pages: [{ messages }],
    });
    const fetchThread = vi.fn<() => ThreadMessagesResult>().mockReturnValue({
      messages,
      threadId: "thread",
    });
    const inbox = new QueryObserver(queryClient, {
      queryFn: fetchInbox,
      queryKey: inboxKey,
      staleTime: Infinity,
    });
    const thread = new QueryObserver(queryClient, {
      queryFn: fetchThread,
      queryKey: threadKey,
      staleTime: Infinity,
    });
    const unsubscribeInbox = inbox.subscribe(() => {});
    const unsubscribeThread = thread.subscribe(() => {});

    await updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId: "mailbox",
        messageId: "a",
        queryClient,
        searchQuery: undefined,
      },
      "read"
    );
    expect(fetchInbox).not.toHaveBeenCalled();
    expect(fetchThread).not.toHaveBeenCalled();
    unsubscribeInbox();
    unsubscribeThread();

    expect(
      queryClient
        .getQueryData<MessagesQueryData>(unreadKey)
        ?.pages[0].messages.map(({ id }) => id)
    ).toStrictEqual(["b"]);
    expect(
      queryClient.getQueryData<MessagesQueryData>(inboxKey)?.pages[0].messages
    ).toMatchObject([
      {
        bodyHtml: "<p>a</p>",
        id: "a",
        isUnread: false,
        labelIds: ["INBOX", "server-label"],
      },
      { id: "b", isUnread: true },
    ]);
    expect(
      queryClient.getQueryData<ThreadMessagesResult>(threadKey)?.messages
    ).toMatchObject([
      { bodyHtml: "<p>a</p>", id: "a", isUnread: false },
      { id: "b", isUnread: true },
    ]);
    expect(
      queryClient.getQueryData<MessagesQueryData>(otherMailboxKey)?.pages[0]
        .messages
    ).toStrictEqual(messages);
  });

  test("reading a thread includes messages loaded only in the thread and reconciles their server labels", async () => {
    const { queryClient, inboxKey, unreadKey, threadKey } = setup();
    queryClient.setQueryData<MessagesQueryData>(inboxKey, {
      pageParams: [undefined],
      pages: [
        {
          messages: [
            {
              id: "a",
              isUnread: true,
              labelIds: ["INBOX", "UNREAD"],
              threadId: "thread",
            },
          ],
        },
      ],
    });
    vi.mocked(rpc.mail.markThreadAsRead).mockResolvedValue({
      messages: [
        { id: "a", isUnread: false, labelIds: ["INBOX"] },
        { id: "b", isUnread: false, labelIds: ["INBOX", "server-label"] },
      ],
      threadId: "thread",
    });

    await updateThreadInMailbox(
      { mailboxId: "mailbox", queryClient, threadId: "thread" },
      "read"
    );

    expect(rpc.mail.markThreadAsRead).toHaveBeenCalledWith(
      expect.objectContaining({ mailboxId: "mailbox", threadId: "thread" }),
      expect.anything()
    );
    expect(rpc.mail.markMessageAsRead).not.toHaveBeenCalled();
    expect(
      queryClient.getQueryData<MessagesQueryData>(unreadKey)?.pages[0].messages
    ).toStrictEqual([]);
    expect(
      queryClient.getQueryData<ThreadMessagesResult>(threadKey)?.messages
    ).toMatchObject([
      { bodyHtml: "<p>a</p>", id: "a", isUnread: false },
      {
        bodyHtml: "<p>b</p>",
        id: "b",
        isUnread: false,
        labelIds: ["INBOX", "server-label"],
      },
    ]);
  });

  test("a failed read restores unread membership and thread metadata after the optimistic update", async () => {
    const { queryClient, inboxKey, unreadKey, threadKey, messages } = setup();
    const failure = new Error("offline");
    vi.mocked(rpc.mail.markThreadAsRead).mockImplementation(() => {
      expect(
        queryClient.getQueryData<MessagesQueryData>(unreadKey)?.pages[0]
          .messages
      ).toStrictEqual([]);
      expect(
        queryClient
          .getQueryData<ThreadMessagesResult>(threadKey)
          ?.messages.every((message) => message.isUnread === false)
      ).toBeTruthy();
      throw failure;
    });

    await expect(
      updateThreadInMailbox(
        { mailboxId: "mailbox", queryClient, threadId: "thread" },
        "read"
      )
    ).rejects.toBe(failure);

    for (const key of [inboxKey, unreadKey]) {
      expect(
        queryClient.getQueryData<MessagesQueryData>(key)?.pages[0].messages
      ).toStrictEqual(messages);
    }
    expect(
      queryClient.getQueryData<ThreadMessagesResult>(threadKey)?.messages
    ).toStrictEqual(messages);
  });

  test("resumes an interrupted read so a successful local action does not hide incoming mail", async () => {
    const { queryClient, inboxKey, messages } = setup();
    const pendingRead = Promise.withResolvers<MessagesQueryData>();
    const fetchInbox = vi
      .fn<() => Promise<MessagesQueryData>>()
      .mockReturnValueOnce(pendingRead.promise)
      .mockResolvedValue({
        pageParams: [undefined],
        pages: [
          {
            messages: [
              { id: "incoming", threadId: "incoming-thread" },
              { ...messages[0], isUnread: false, labelIds: ["INBOX"] },
              messages[1],
            ],
          },
        ],
      });
    const inbox = new QueryObserver(queryClient, {
      queryFn: fetchInbox,
      queryKey: inboxKey,
      staleTime: Infinity,
    });
    const unsubscribe = inbox.subscribe(() => {});
    const reading = inbox.refetch();
    vi.mocked(rpc.mail.markMessageAsRead).mockResolvedValue({
      id: "a",
      isUnread: false,
      labelIds: ["INBOX"],
    });
    await updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId: "mailbox",
        messageId: "a",
        queryClient,
        searchQuery: undefined,
      },
      "read"
    );
    await reading;
    await vi.waitFor(() => {
      expect(
        inbox
          .getCurrentResult()
          .data?.pages[0].messages.map((message) => message.id)
      ).toContain("incoming");
    });
    expect(
      inbox
        .getCurrentResult()
        .data?.pages[0].messages.find((message) => message.id === "a")?.isUnread
    ).toBeFalsy();
    unsubscribe();
    queryClient.clear();
  });

  test("an authoritative Snooze leaves the Inbox at once, serializes a read and keeps incoming mail", async () => {
    const { queryClient, inboxKey, threadKey } = setup();
    const response =
      Promise.withResolvers<Awaited<ReturnType<typeof rpc.mail.applySnooze>>>();
    const started = Promise.withResolvers<null>();
    const readResponse =
      Promise.withResolvers<
        Awaited<ReturnType<typeof rpc.mail.markMessageAsRead>>
      >();
    vi.mocked(rpc.mail.applySnooze).mockImplementation(async () => {
      started.resolve(null);
      return await response.promise;
    });
    let snoozeCompleted = false;
    let readSawCompletion = false;
    vi.mocked(rpc.mail.markMessageAsRead).mockImplementation(async () => {
      readSawCompletion = snoozeCompleted;
      return await readResponse.promise;
    });
    const snooze = applySnoozeInMailbox(
      queryClient,
      "mailbox",
      [{ expectedVersion: null, messageIds: ["a"], threadId: "thread" }],
      {
        kind: "snooze",
        returnAt: new Date(Date.now() + 86_400_000).toISOString(),
        timeZone: "UTC",
      }
    );
    await started.promise;
    const beforeRead = queryClient
      .getQueryData<MessagesQueryData>(inboxKey)
      ?.pages[0].messages.find((message) => message.id === "a");
    updateMailQueryFromServer<MessagesQueryData>(
      queryClient,
      inboxKey,
      (current) =>
        current === undefined
          ? current
          : {
              ...current,
              pages: current.pages.map((page, index) =>
                index === 0
                  ? {
                      ...page,
                      messages: [
                        ...page.messages,
                        {
                          id: "incoming",
                          labelIds: ["INBOX"],
                          threadId: "new-thread",
                        },
                      ],
                    }
                  : page
              ),
            }
    );
    const read = updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId: "mailbox",
        messageId: "a",
        queryClient,
        searchQuery: undefined,
      },
      "read"
    );
    await Promise.resolve();
    snoozeCompleted = true;
    response.resolve({ targets: [{ status: "applied", threadId: "thread" }] });
    readResponse.resolve({ id: "a", isUnread: false, labelIds: [] });
    await Promise.all([snooze, read]);
    expect(beforeRead).toBeUndefined();
    expect(readSawCompletion).toBeTruthy();
    const messageIds = queryClient
      .getQueryData<MessagesQueryData>(inboxKey)
      ?.pages[0].messages.map((message) => message.id);
    expect(messageIds).not.toContain("a");
    expect(messageIds).toContain("incoming");
    expect(
      queryClient
        .getQueryData<ThreadMessagesResult>(threadKey)
        ?.messages.find((message) => message.id === "a")
    ).toMatchObject({ bodyHtml: "<p>a</p>", isUnread: false });
    queryClient.clear();
  });

  test("a Snooze restores failed conversations to the Inbox and refreshes unread counts", async () => {
    const queryClient = new QueryClient();
    const messages: MessageListItem[] = ["kept", "snoozed"].map((id) => ({
      id,
      labelIds: ["INBOX", "UNREAD"],
      threadId: id,
    }));
    const inboxKey = getMessagesQueryKey("mailbox", "inbox");
    const unreadKey = getMessagesQueryKey("mailbox", "unread");
    const otherMailboxKey = getMessagesQueryKey("other-mailbox", "inbox");
    for (const key of [inboxKey, unreadKey, otherMailboxKey]) {
      queryClient.setQueryData<MessagesQueryData>(key, {
        pageParams: [undefined],
        pages: [{ messages }],
      });
    }
    queryClient.setQueryData(getGmailUnreadCountsQueryKey(), {});
    const response =
      Promise.withResolvers<Awaited<ReturnType<typeof rpc.mail.applySnooze>>>();
    vi.mocked(rpc.mail.applySnooze).mockReturnValue(response.promise);
    const snooze = applySnoozeInMailbox(
      queryClient,
      "mailbox",
      messages.map((message) => ({
        expectedVersion: null,
        messageIds: [message.id],
        threadId: message.threadId,
      })),
      {
        kind: "snooze",
        returnAt: new Date(Date.now() + 86_400_000).toISOString(),
        timeZone: "UTC",
      }
    );
    const inboxIds = () =>
      queryClient
        .getQueryData<MessagesQueryData>(inboxKey)
        ?.pages[0].messages.map((message) => message.id);
    await vi.waitFor(() => {
      expect(inboxIds()).toHaveLength(0);
    });
    response.resolve({
      targets: [
        { status: "failed", threadId: "kept" },
        { status: "applied", threadId: "snoozed" },
      ],
    });
    await snooze;
    expect(inboxIds()).toStrictEqual(["kept"]);
    for (const key of [unreadKey, otherMailboxKey]) {
      expect(
        queryClient.getQueryData<MessagesQueryData>(key)?.pages[0].messages
      ).toHaveLength(2);
    }
    expect(
      queryClient.getQueryState(getGmailUnreadCountsQueryKey())?.isInvalidated
    ).toBeTruthy();
    queryClient.clear();
  });

  test("coalesces unsent changes and preserves incoming mail when an earlier write fails", async () => {
    const { queryClient, inboxKey } = setup();
    const first = Promise.withResolvers<{
      id: string;
      isUnread: boolean;
      labelIds: string[];
    }>();
    vi.mocked(rpc.mail.updateMessageLabels)
      .mockImplementationOnce(async () => await first.promise)
      .mockResolvedValueOnce({
        id: "a",
        isUnread: true,
        labelIds: ["INBOX", "UNREAD", "work"],
      });
    const args = {
      mailbox: "inbox" as const,
      mailboxId: "mailbox",
      messageId: "a",
      queryClient,
      searchQuery: undefined,
    };
    const add = updateMessageInMailbox(args, { addLabelIds: ["work"] });
    // oxlint-disable-next-line vitest/valid-expect -- Attach rejection handling before deliberately rejecting the deferred provider call.
    const failed = expect(add).rejects.toThrow("failed");
    await Promise.resolve();
    const remove = updateMessageInMailbox(args, { removeLabelIds: ["work"] });
    const restore = updateMessageInMailbox(args, { addLabelIds: ["work"] });
    queryClient.setQueryData<MessagesQueryData>(inboxKey, {
      pageParams: [undefined],
      pages: [
        {
          messages: [
            { id: "new", labelIds: ["INBOX"], threadId: "new-thread" },
            {
              id: "a",
              isUnread: true,
              labelIds: ["INBOX", "UNREAD"],
              threadId: "thread",
            },
          ],
        },
      ],
    });
    first.reject(new Error("failed"));
    await Promise.all([failed, remove, restore]);
    expect(rpc.mail.updateMessageLabels).toHaveBeenCalledTimes(2);
    const messages =
      queryClient.getQueryData<MessagesQueryData>(inboxKey)?.pages[0].messages;
    expect(messages?.map((message) => message.id)).toContain("new");
    expect(messages?.find((message) => message.id === "a")?.labelIds).toContain(
      "work"
    );
  });

  test("keeps provider deltas separate from a failed optimistic label", async () => {
    const { queryClient, inboxKey } = setup();
    const first = Promise.withResolvers<{
      id: string;
      isUnread: boolean;
      labelIds: string[];
    }>();
    vi.mocked(rpc.mail.updateMessageLabels).mockImplementationOnce(
      async () => await first.promise
    );
    const action = updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId: "mailbox",
        messageId: "a",
        queryClient,
        searchQuery: undefined,
      },
      { addLabelIds: ["work"] }
    );
    // oxlint-disable-next-line vitest/valid-expect -- Attach rejection handling before rejecting the deferred provider call.
    const failure = expect(action).rejects.toThrow("failed");
    await Promise.resolve();
    updateMailQueryFromServer<MessagesQueryData>(
      queryClient,
      inboxKey,
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            messages: [
              ...page.messages,
              { id: "new", labelIds: ["INBOX"], threadId: "new-thread" },
            ],
          })),
        }
    );
    first.reject(new Error("failed"));
    await failure;
    const messages =
      queryClient.getQueryData<MessagesQueryData>(inboxKey)?.pages[0].messages;
    expect(
      messages?.find((message) => message.id === "a")?.labelIds
    ).not.toContain("work");
    expect(messages?.map((message) => message.id)).toContain("new");
  });

  test("stops queued writes and ignores in-flight responses after session disposal", async () => {
    const { queryClient } = setup();
    const first = Promise.withResolvers<{
      id: string;
      isUnread: boolean;
      labelIds: string[];
    }>();
    vi.mocked(rpc.mail.updateMessageLabels).mockImplementationOnce(
      async () => await first.promise
    );
    const args = {
      mailbox: "inbox" as const,
      mailboxId: "mailbox",
      messageId: "a",
      queryClient,
      searchQuery: undefined,
    };
    const add = updateMessageInMailbox(args, { addLabelIds: ["work"] });
    await Promise.resolve();
    const remove = updateMessageInMailbox(args, { removeLabelIds: ["work"] });
    const results = Promise.allSettled([add, remove]);
    disposeMailMutations(queryClient);
    queryClient.clear();
    first.resolve({
      id: "a",
      isUnread: true,
      labelIds: ["INBOX", "UNREAD", "work"],
    });
    const settled = await results;
    expect(settled.map((result) => result.status)).toStrictEqual([
      "rejected",
      "rejected",
    ]);
    expect(rpc.mail.updateMessageLabels).toHaveBeenCalledOnce();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  test("a slow background read cannot overwrite a confirmed mutation", async () => {
    const { queryClient, threadKey, messages } = setup();
    const write = Promise.withResolvers<{
      id: string;
      isUnread: boolean;
      labelIds: string[];
    }>();
    const staleRead = Promise.withResolvers<ThreadMessagesResult>();
    vi.mocked(rpc.mail.updateMessageLabels).mockImplementationOnce(
      async () => await write.promise
    );
    const mutation = updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId: "mailbox",
        messageId: "a",
        queryClient,
        searchQuery: undefined,
      },
      { addLabelIds: ["work"] }
    );
    await Promise.resolve();
    const readOutcome = Promise.allSettled([
      queryClient.query({
        queryFn: async () => await staleRead.promise,
        queryKey: threadKey,
      }),
    ]);
    write.resolve({
      id: "a",
      isUnread: true,
      labelIds: ["INBOX", "UNREAD", "work"],
    });
    await mutation;
    staleRead.resolve({ messages, threadId: "thread" });
    await readOutcome;
    expect(
      queryClient.getQueryData<ThreadMessagesResult>(threadKey)?.messages[0]
        .labelIds
    ).toContain("work");
  });

  test("updates an already-retained filtered row immediately when trashed or bulk-spammed", async () => {
    const queryClient = new QueryClient();
    const unreadKey = getMessagesQueryKey("mailbox", "unread");
    const retainedKey = getRetainedConversationQueryKey("mailbox", "thread");
    const threadKey = getThreadQueryKey("mailbox", "thread");
    const row: MessageListItem = {
      id: "a",
      isUnread: true,
      labelIds: ["INBOX", "UNREAD"],
      threadId: "thread",
      threadLabelIds: ["INBOX", "UNREAD"],
    };
    queryClient.setQueryData<MessagesQueryData>(unreadKey, {
      pageParams: [undefined],
      pages: [{ messages: [row] }],
    });
    queryClient.setQueryData<ThreadMessagesResult>(threadKey, {
      messages: [row],
      threadId: "thread",
    });
    const unsubscribe = new QueryObserver(queryClient, {
      initialData: { pageParams: [undefined], pages: [{ messages: [row] }] },
      queryKey: unreadKey,
      staleTime: Infinity,
    }).subscribe(() => {});

    try {
      vi.mocked(rpc.mail.markThreadAsRead).mockResolvedValueOnce({
        messages: [{ id: "a", isUnread: false, labelIds: ["INBOX"] }],
        threadId: "thread",
      });
      await updateThreadInMailbox(
        { mailboxId: "mailbox", queryClient, threadId: "thread" },
        "read"
      );
      expect(
        queryClient.getQueryData<MessagesQueryData>(unreadKey)?.pages[0]
          .messages
      ).toHaveLength(0);
      expect(
        queryClient.getQueryData<MessageListItem>(retainedKey)?.labelIds
      ).toContain("INBOX");

      const trashWrite = Promise.withResolvers<{
        messages: { id: string; isUnread: boolean; labelIds: string[] }[];
        threadId: string;
      }>();
      vi.mocked(rpc.mail.moveThreadToTrash).mockImplementationOnce(
        async () => await trashWrite.promise
      );
      const trashAction = updateThreadInMailbox(
        { mailboxId: "mailbox", queryClient, threadId: "thread" },
        "trash"
      );
      expect(
        queryClient.getQueryData<MessageListItem>(retainedKey)?.labelIds
      ).toContain("TRASH");
      expect(
        queryClient.getQueryData<MessageListItem>(retainedKey)?.threadLabelIds
      ).toContain("TRASH");

      trashWrite.resolve({
        messages: [{ id: "a", isUnread: false, labelIds: ["TRASH"] }],
        threadId: "thread",
      });
      await trashAction;
      expect(
        queryClient.getQueryData<MessageListItem>(retainedKey)?.labelIds
      ).toContain("TRASH");

      vi.mocked(rpc.mail.applyChanges).mockResolvedValueOnce({
        targets: [
          {
            messageIds: ["a"],
            status: "applied",
            threadId: "thread",
          },
        ],
      });
      await applyBulkChangesInMailbox(
        queryClient,
        "mailbox",
        [{ messageIds: ["a"], threadId: "thread" }],
        { destination: "spam", kind: "move" }
      );
      const spammedRetained =
        queryClient.getQueryData<MessageListItem>(retainedKey);
      expect(spammedRetained?.labelIds).toContain("SPAM");
      expect(spammedRetained?.threadLabelIds).toContain("SPAM");
    } finally {
      unsubscribe();
      disposeMailMutations(queryClient);
    }
  });
});

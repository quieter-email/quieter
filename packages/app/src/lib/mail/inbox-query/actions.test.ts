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
import type { MailPlacementUndo } from "@quieter/app/lib/mail/inbox-query/actions";
import type { CountedRows } from "@quieter/app/lib/mail/inbox-query/counted-rows";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import {
  getMessagesQueryKey,
  getRetainedConversationQueryKey,
  getSidebarMailCountQueryKey,
  getUnreadInboxQueryKey,
} from "@quieter/app/lib/mail/inbox-query/keys";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query";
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
      undoChanges: vi.fn<typeof rpc.mail.undoChanges>(),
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

const activeThread = (threadId: string) => ({
  conversationFolder: "active" as const,
  messageIds: [],
  threadId,
});

describe("counts beside the list", () => {
  const mailboxId = "mailbox";
  const countKey = (entry: MailboxCategory) => [
    ...getSidebarMailCountQueryKey(mailboxId, entry),
    "user",
  ];
  const unreadInboxKey = getUnreadInboxQueryKey(mailboxId);
  const setupCounts = () => {
    const queryClient = new QueryClient();
    const messages: MessageListItem[] = ["one", "two"].map((id) => ({
      id: `${id}-latest`,
      isUnread: true,
      labelIds: ["INBOX", "UNREAD"],
      threadId: id,
      threadInboxIncomingMessageIds: [`${id}-latest`, `${id}-earlier`],
      threadLabelIds: ["INBOX", "UNREAD"],
      threadUnreadMessageIds: [`${id}-latest`, `${id}-earlier`],
    }));
    queryClient.setQueryData<MessagesQueryData>(
      getMessagesQueryKey(mailboxId, "inbox"),
      { pageParams: [undefined], pages: [{ messages }] }
    );
    const unloaded = "not-loaded";
    for (const [key, ids] of [
      [countKey("inbox"), ["one", "two", unloaded]],
      [countKey("unread"), ["one", "two", unloaded]],
      [countKey("trash"), []],
      [unreadInboxKey, ["one", "two", unloaded]],
      [getUnreadInboxQueryKey("other-mailbox"), ["one"]],
    ] as const) {
      queryClient.setQueryData<CountedRows>(key, {
        ids: [...ids],
        more: false,
      });
    }
    const count = (key: readonly unknown[]) =>
      queryClient.getQueryData<CountedRows>(key)?.ids.length;
    return { count, queryClient };
  };
  afterEach(() => {
    vi.resetAllMocks();
  });

  test("move in the same tick as the list and only roll back the failed conversation", async () => {
    const { count, queryClient } = setupCounts();
    const response =
      Promise.withResolvers<
        Awaited<ReturnType<typeof rpc.mail.applyChanges>>
      >();
    vi.mocked(rpc.mail.applyChanges).mockReturnValue(response.promise);
    const trash = applyBulkChangesInMailbox(
      queryClient,
      mailboxId,
      [activeThread("one"), activeThread("two")],
      { destination: "trash", kind: "move" },
      { returnUnconfirmed: true }
    );
    expect(count(countKey("inbox"))).toBe(1);
    expect(count(countKey("unread"))).toBe(1);
    expect(count(countKey("trash"))).toBe(2);
    expect(count(unreadInboxKey)).toBe(1);
    response.resolve({
      targets: [
        {
          messageIds: ["one-latest"],
          status: "applied",
          threadId: "one",
        },
        { status: "failed", threadId: "two" },
      ],
    });
    await trash;
    expect(count(countKey("inbox"))).toBe(2);
    expect(count(countKey("trash"))).toBe(1);
    expect(count(unreadInboxKey)).toBe(2);
    expect(count(getUnreadInboxQueryKey("other-mailbox"))).toBe(1);
    disposeMailMutations(queryClient);
  });

  test("marking a conversation read counts it once when a refetch lands first", async () => {
    const { count, queryClient } = setupCounts();
    const response =
      Promise.withResolvers<
        Awaited<ReturnType<typeof rpc.mail.applyChanges>>
      >();
    vi.mocked(rpc.mail.applyChanges).mockReturnValue(response.promise);
    const read = applyBulkChangesInMailbox(
      queryClient,
      mailboxId,
      [activeThread("one")],
      { kind: "set-read", read: true },
      { returnUnconfirmed: true }
    );
    expect(count(unreadInboxKey)).toBe(2);
    expect(count(countKey("inbox"))).toBe(3);
    queryClient.setQueryData<CountedRows>(unreadInboxKey, {
      ids: ["two", "not-loaded"],
      more: false,
    });
    expect(count(unreadInboxKey)).toBe(2);
    queryClient.setQueryData<CountedRows>(unreadInboxKey, {
      ids: ["one", "two", "not-loaded", "arrived"],
      more: false,
    });
    expect(count(unreadInboxKey)).toBe(3);
    response.resolve({
      targets: [
        {
          messageIds: ["one-latest", "one-earlier"],
          status: "applied",
          threadId: "one",
        },
      ],
    });
    await read;
    expect(count(unreadInboxKey)).toBe(3);
    disposeMailMutations(queryClient);
  });

  test("reading one of several unread messages keeps the conversation counted", async () => {
    const { count, queryClient } = setupCounts();
    const response =
      Promise.withResolvers<
        Awaited<ReturnType<typeof rpc.mail.markMessageAsRead>>
      >();
    vi.mocked(rpc.mail.markMessageAsRead).mockReturnValue(response.promise);
    const read = updateMessageInMailbox(
      {
        mailbox: "inbox",
        mailboxId,
        messageId: "one-latest",
        queryClient,
        searchQuery: null,
      },
      "read"
    );
    expect(count(unreadInboxKey)).toBe(3);
    response.resolve({
      id: "one-latest",
      isUnread: false,
      labelIds: ["INBOX"],
    });
    await read;
    disposeMailMutations(queryClient);
  });
});

describe("undoing a placement action", () => {
  const mailboxId = "mailbox";
  const inboxKey = getMessagesQueryKey(mailboxId, "inbox");
  const searchKey = getMessagesQueryKey(mailboxId, "inbox", "invoice");
  const unreadInboxKey = getUnreadInboxQueryKey(mailboxId);
  const setupUndo = () => {
    const queryClient = new QueryClient();
    const messages: MessageListItem[] = ["new", "middle", "old"].map(
      (id, index) => ({
        id: `${id}-message`,
        internalDate: String(3000 - index * 1000),
        isUnread: true,
        labelIds: ["INBOX", "UNREAD"],
        threadId: id,
        threadInboxIncomingMessageIds: [`${id}-message`],
        threadLabelIds: ["INBOX", "UNREAD"],
        threadUnreadMessageIds: [`${id}-message`],
      })
    );
    for (const key of [inboxKey, searchKey]) {
      queryClient.setQueryData<MessagesQueryData>(key, {
        pageParams: [undefined],
        pages: [{ messages, nextPageToken: "more" }],
      });
    }
    queryClient.setQueryData<CountedRows>(unreadInboxKey, {
      ids: ["new", "middle", "old"],
      more: false,
    });
    const action =
      Promise.withResolvers<
        Awaited<ReturnType<typeof rpc.mail.applyChanges>>
      >();
    const reversal =
      Promise.withResolvers<Awaited<ReturnType<typeof rpc.mail.undoChanges>>>();
    vi.mocked(rpc.mail.applyChanges).mockReturnValue(action.promise);
    vi.mocked(rpc.mail.undoChanges).mockReturnValue(reversal.promise);
    const undo: MailPlacementUndo[] = [];
    const done = applyBulkChangesInMailbox(
      queryClient,
      mailboxId,
      [{ messageIds: ["old-message"], threadId: "old" }],
      { kind: "set-placement", placement: "done" },
      { returnUnconfirmed: true, undo }
    );
    const rows = (key: readonly unknown[]) =>
      queryClient
        .getQueryData<MessagesQueryData>(key)
        ?.pages.flatMap((page) =>
          page.messages.map(({ threadId }) => threadId)
        );
    const unreadCount = () =>
      queryClient.getQueryData<CountedRows>(unreadInboxKey)?.ids.length;
    const confirmAction = async () => {
      action.resolve({
        targets: [
          { messageIds: ["old-message"], status: "applied", threadId: "old" },
        ],
        undo: { expiresAt: "2027-01-01T00:00:00.000Z", requestId: "request" },
      });
      await done;
    };
    return {
      action,
      confirmAction,
      done,
      queryClient,
      reversal,
      rows,
      undo,
      unreadCount,
    };
  };
  const all = ["new", "middle", "old"];
  const withoutOld = ["new", "middle"];
  afterEach(() => {
    vi.resetAllMocks();
  });

  test("puts the row back in every list and count before the server answers", async () => {
    const { confirmAction, queryClient, reversal, rows, undo, unreadCount } =
      setupUndo();
    expect(rows(inboxKey)).toStrictEqual(withoutOld);
    expect(rows(searchKey)).toStrictEqual(withoutOld);
    expect(unreadCount()).toBe(2);
    await confirmAction();
    const restored = undo[0].restore();
    expect(rows(inboxKey)).toStrictEqual(all);
    expect(rows(searchKey)).toStrictEqual(all);
    expect(unreadCount()).toBe(3);
    reversal.resolve({ restored: 1, skipped: 0 });
    await expect(restored).resolves.toStrictEqual({ restored: 1, skipped: 0 });
    expect(rows(inboxKey)).toStrictEqual(all);
    expect(unreadCount()).toBe(3);
    disposeMailMutations(queryClient);
  });

  test("waits for an unfinished action before asking the server to reverse it", async () => {
    const { confirmAction, queryClient, reversal, rows, undo, unreadCount } =
      setupUndo();
    const restored = undo[0].restore();
    expect(rows(inboxKey)).toStrictEqual(all);
    expect(unreadCount()).toBe(3);
    expect(rpc.mail.undoChanges).not.toHaveBeenCalled();
    await confirmAction();
    expect(rows(inboxKey)).toStrictEqual(all);
    reversal.resolve({ restored: 1, skipped: 0 });
    await restored;
    expect(rpc.mail.undoChanges).toHaveBeenCalledExactlyOnceWith({
      mailboxId,
      requestId: "request",
    });
    expect(rows(inboxKey)).toStrictEqual(all);
    disposeMailMutations(queryClient);
  });

  test("takes the row away again when the server refuses", async () => {
    const { confirmAction, queryClient, reversal, rows, undo, unreadCount } =
      setupUndo();
    await confirmAction();
    const restored = undo[0].restore();
    expect(rows(inboxKey)).toStrictEqual(all);
    reversal.reject(new Error("Too late"));
    await expect(restored).rejects.toThrow("Too late");
    expect(rows(inboxKey)).toStrictEqual(withoutOld);
    expect(rows(searchKey)).toStrictEqual(withoutOld);
    expect(unreadCount()).toBe(2);
    disposeMailMutations(queryClient);
  });

  test("restores conversations shown by a sent reply or kept only by a filter", async () => {
    const queryClient = new QueryClient();
    const reply: MessageListItem = {
      id: "reply",
      internalDate: "2000",
      labelIds: ["SENT"],
      threadId: "answered",
      threadInboxIncomingMessageIds: ["question"],
      threadLabelIds: ["INBOX", "SENT"],
    };
    const kept: MessageListItem = {
      id: "kept",
      internalDate: "1000",
      labelIds: ["INBOX"],
      threadId: "kept",
      threadInboxIncomingMessageIds: ["kept"],
      threadLabelIds: ["INBOX"],
    };
    const keptKey = getRetainedConversationQueryKey(mailboxId, "kept");
    const inboxCountKey = [
      ...getSidebarMailCountQueryKey(mailboxId, "inbox"),
      "user",
    ];
    queryClient.setQueryData<MessagesQueryData>(inboxKey, {
      pageParams: [undefined],
      pages: [{ messages: [reply] }],
    });
    queryClient.setQueryData<MessageListItem>(keptKey, kept);
    // An open conversation has no thread-level placement on its messages.
    queryClient.setQueryData<ThreadMessagesResult>(
      getThreadQueryKey(mailboxId, "answered"),
      {
        messages: [
          { id: "question", labelIds: ["INBOX"], threadId: "answered" },
          { id: "reply", labelIds: ["SENT"], threadId: "answered" },
        ],
        threadId: "answered",
      }
    );
    queryClient.setQueryData<CountedRows>(inboxCountKey, {
      ids: ["answered", "kept"],
      more: false,
    });
    vi.mocked(rpc.mail.applyChanges).mockResolvedValue({
      targets: [
        {
          messageIds: ["question", "reply"],
          status: "applied",
          threadId: "answered",
        },
        { messageIds: ["kept"], status: "applied", threadId: "kept" },
      ],
      undo: { expiresAt: "2027-01-01T00:00:00.000Z", requestId: "request" },
    });
    vi.mocked(rpc.mail.undoChanges).mockResolvedValue({
      restored: 2,
      skipped: 0,
    });
    const undo: MailPlacementUndo[] = [];
    const inboxCount = () =>
      queryClient.getQueryData<CountedRows>(inboxCountKey)?.ids.length;
    await applyBulkChangesInMailbox(
      queryClient,
      mailboxId,
      [
        { messageIds: ["question", "reply"], threadId: "answered" },
        { messageIds: ["kept"], threadId: "kept" },
      ],
      { kind: "set-placement", placement: "done" },
      { returnUnconfirmed: true, undo }
    );
    expect(inboxCount()).toBe(0);
    const restored = undo[0].restore();
    expect(inboxCount()).toBe(2);
    expect(
      queryClient
        .getQueryData<MessagesQueryData>(inboxKey)
        ?.pages.flatMap(({ messages }) => messages)
    ).toMatchObject([reply, kept]);
    expect(queryClient.getQueryData(keptKey)).toMatchObject(kept);
    await restored;
    disposeMailMutations(queryClient);
  });

  test("has nothing to reverse when the action itself failed", async () => {
    const { action, done, queryClient, rows, undo, unreadCount } = setupUndo();
    const restored = undo[0].restore();
    action.reject(new Error("Rejected"));
    await expect(done).rejects.toThrow("Rejected");
    await expect(restored).resolves.toBeNull();
    expect(undo).toHaveLength(0);
    expect(rpc.mail.undoChanges).not.toHaveBeenCalled();
    expect(rows(inboxKey)).toStrictEqual(all);
    expect(unreadCount()).toBe(3);
    disposeMailMutations(queryClient);
  });
});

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
    const unreadInboxKey = getUnreadInboxQueryKey("mailbox");
    queryClient.setQueryData<CountedRows>(unreadInboxKey, {
      ids: ["kept", "snoozed"],
      more: false,
    });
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
    expect(
      queryClient.getQueryData<CountedRows>(unreadInboxKey)?.ids
    ).toHaveLength(0);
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
      queryClient.getQueryData<CountedRows>(unreadInboxKey)?.ids
    ).toStrictEqual(["kept"]);
    expect(
      queryClient.getQueryState(unreadInboxKey)?.isInvalidated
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
});

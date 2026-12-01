import { setTimeout as waitForTimeout } from "node:timers/promises";

import type {
  ListConversationRowsResult,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { runMailMutation } from "@quieter/app/lib/mail-mutations";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { applyMessageToCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import {
  applyMailboxSyncDelta,
  messagesQueryOptions,
} from "@quieter/app/lib/mail/inbox-query/sync";
import { rpc } from "@quieter/app/lib/orpc";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import {
  invalidateRetainedConversations,
  retainedConversationQueryOptions,
} from "./retained-conversations";

vi.mock(import("@quieter/app/lib/orpc"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      mail: {
        ...actual.rpc.mail,
        listConversationRows: vi.fn<typeof rpc.mail.listConversationRows>(),
        listThreads: vi.fn<typeof rpc.mail.listThreads>(),
      },
    },
  };
});

const snapshot = (id: string): MessageListItem => ({
  id,
  isUnread: true,
  labelIds: ["INBOX", "UNREAD"],
  threadId: id,
});
const read = vi.mocked(rpc.mail.listConversationRows);
const listThreads = vi.mocked(rpc.mail.listThreads);

describe("retained conversation reads", () => {
  beforeEach(() => {
    read.mockReset();
    listThreads.mockReset();
  });

  test("batches peer reads by mailbox and keeps their requests alive when a caller leaves", async () => {
    const client = new QueryClient();
    const results = Promise.withResolvers<ListConversationRowsResult>();
    read.mockImplementation(async ({ conversations, mailboxId }) =>
      mailboxId === "other"
        ? {
            conversations: conversations.map(({ threadId }) => ({
              row: null,
              threadId,
            })),
          }
        : await results.promise
    );
    const first = retainedConversationQueryOptions(
      "mailbox",
      snapshot("first")
    );
    const remaining = retainedConversationQueryOptions(
      "mailbox",
      snapshot("remaining")
    );
    const other = retainedConversationQueryOptions(
      "other",
      snapshot("remaining")
    );
    const firstRead = client.query(first);
    const remainingRead = client.query(remaining);
    const otherRead = client.query(other);
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2);
    });
    await client.cancelQueries({ queryKey: first.queryKey });
    const updated = {
      ...snapshot("remaining"),
      isUnread: false,
      labelIds: ["TRASH"],
    };
    results.resolve({
      conversations: [{ row: updated, threadId: updated.threadId }],
    });
    await expect(firstRead).resolves.toMatchObject({ isUnread: true });
    await expect(remainingRead).resolves.toMatchObject(updated);
    await expect(otherRead).resolves.toBeNull();
    const mailboxBatch = read.mock.calls.find(
      ([input]) => input.mailboxId === "mailbox"
    );
    expect(mailboxBatch?.[0].conversations).toStrictEqual([
      { anchorMessageId: "first", threadId: "first" },
      { anchorMessageId: "remaining", threadId: "remaining" },
    ]);
    expect(mailboxBatch?.[1]?.signal?.aborted).toBeFalsy();
    client.clear();
  });

  test("only refreshes affected retained conversations after an unrelated list sync or prefetch", async () => {
    const client = new QueryClient();
    read.mockImplementation(async ({ conversations }) => {
      await Promise.resolve();
      return {
        conversations: conversations.map(({ threadId }) => ({
          row: { ...snapshot(threadId), isUnread: false },
          threadId,
        })),
      };
    });
    listThreads.mockResolvedValue({ messages: [] });
    const options = retainedConversationQueryOptions(
      "mailbox",
      snapshot("affected")
    );
    const untouched = retainedConversationQueryOptions(
      "mailbox",
      snapshot("untouched")
    );
    client.setQueryData(options.queryKey, snapshot("affected"));
    client.setQueryData(untouched.queryKey, snapshot("untouched"));
    const unmount = new QueryObserver(client, options).subscribe(() => {});
    const unmountUntouched = new QueryObserver(client, untouched).subscribe(
      () => {}
    );
    try {
      await client.infiniteQuery(messagesQueryOptions("mailbox", "inbox"));
      await client.infiniteQuery(messagesQueryOptions("mailbox", "unread"));
      expect(read).not.toHaveBeenCalled();

      await applyMailboxSyncDelta(
        client,
        "mailbox",
        getMessagesQueryKey("mailbox", "inbox"),
        [],
        ["affected"],
        undefined,
        [],
        []
      );
      await vi.waitFor(() => {
        expect(client.getQueryData(options.queryKey)).toMatchObject({
          isUnread: false,
        });
      });
      expect(client.getQueryData(untouched.queryKey)?.isUnread).toBeTruthy();
      expect(read).toHaveBeenCalledOnce();
    } finally {
      unmount();
      unmountUntouched();
      client.clear();
    }
  });

  test("preserves a pending local removal over a server read and rolls back a failed write", async () => {
    const client = new QueryClient();
    const row = snapshot("message");
    const mailboxId = "mailbox";
    const queryKey = getMessagesQueryKey(mailboxId, "unread");
    const list: MessagesQueryData = {
      pageParams: [undefined],
      pages: [{ messages: [row] }],
    };
    const unmount = new QueryObserver(client, {
      initialData: list,
      queryKey,
      staleTime: Infinity,
    }).subscribe(() => {});
    const write = Promise.withResolvers<never>();
    const options = retainedConversationQueryOptions(mailboxId, row);
    read.mockResolvedValue({
      conversations: [{ row, threadId: row.threadId }],
    });
    const mutation = runMailMutation(client, {
      apply: () => {
        applyMessageToCachedMailboxQueries(client, mailboxId, {
          ...row,
          isUnread: false,
          labelIds: ["INBOX"],
        });
      },
      execute: async () => await write.promise,
      mailboxId,
      targets: [row.threadId],
    });
    await waitForTimeout(0);
    const unmountRetained = new QueryObserver(client, options).subscribe(
      () => {}
    );
    try {
      expect(
        client.getQueryData<MessagesQueryData>(queryKey)?.pages[0]?.messages
      ).toHaveLength(0);
      expect(client.getQueryData(options.queryKey)).toMatchObject({
        isUnread: false,
      });
      await Promise.resolve();
      expect(read).not.toHaveBeenCalled();

      await invalidateRetainedConversations(
        client,
        mailboxId,
        new Set([row.threadId])
      );
      expect(read).toHaveBeenCalledOnce();
      expect(client.getQueryData(options.queryKey)).toMatchObject({
        isUnread: false,
      });

      const failure = new Error("Mutation rejected");
      write.reject(failure);
      await expect(mutation).rejects.toBe(failure);
      expect(
        client.getQueryData<MessagesQueryData>(queryKey)?.pages[0]?.messages
      ).toContainEqual(row);
      expect(client.getQueryData(options.queryKey)?.isUnread).toBeTruthy();
    } finally {
      unmount();
      unmountRetained();
      client.clear();
    }
  });
});

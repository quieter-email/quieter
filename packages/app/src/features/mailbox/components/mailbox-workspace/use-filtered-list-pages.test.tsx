// @vitest-environment jsdom

import type {
  ListMessagesPageResult,
  MailboxCategory,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import {
  invalidateRetainedConversations,
  seedRetainedConversationIfFiltered,
} from "@quieter/app/lib/mail/retained-conversations";
import { rpc } from "@quieter/app/lib/orpc";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, test, vi } from "vite-plus/test";

import { useFilteredListPages } from "./use-filtered-list-pages";

vi.mock(import("@quieter/app/lib/orpc"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      mail: {
        ...actual.rpc.mail,
        listConversationRows: vi.fn<typeof rpc.mail.listConversationRows>(),
      },
    },
  };
});

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const mailboxId = "connected";
const FilteredList = ({
  mailbox = "unread",
  pages,
  scopeKey,
  searchQuery,
}: {
  mailbox?: MailboxCategory;
  pages: ListMessagesPageResult[] | undefined;
  scopeKey: string;
  searchQuery?: string;
}) => {
  const { filteredPages } = useFilteredListPages({
    isRefreshing: false,
    pages,
    queryKey: getMessagesQueryKey(mailboxId, mailbox, searchQuery),
    scopeKey,
  });
  return (
    <ul>
      {filteredPages?.flatMap((page) =>
        page.messages.map((row) => (
          <li key={row.id}>
            {[
              row.id,
              row.isUnread === true ? "unread" : "read",
              row.labelIds?.join(","),
            ].join(" ")}
          </li>
        ))
      )}
    </ul>
  );
};

describe(useFilteredListPages, () => {
  test("refreshes an unopened row after it stops matching and removes it only after confirmed deletion", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    const read = vi.mocked(rpc.mail.listConversationRows);
    const row: MessageListItem = {
      bodyText: "Original body",
      id: "original",
      isUnread: true,
      labelIds: ["INBOX", "UNREAD"],
      threadId: "thread",
    };
    const reply: MessageListItem = {
      id: "reply",
      isUnread: false,
      labelIds: ["INBOX"],
      threadId: row.threadId,
    };
    read.mockResolvedValue({
      conversations: [{ row: reply, threadId: row.threadId }],
    });
    const render = async (
      messages: MessageListItem[] | null,
      scopeKey = "visit"
    ) => {
      await act(async () => {
        await Promise.resolve();
        root.render(
          <QueryClientProvider client={client}>
            <FilteredList
              pages={messages === null ? undefined : [{ messages }]}
              scopeKey={scopeKey}
            />
          </QueryClientProvider>
        );
      });
    };
    const refresh = async () => {
      await act(async () => {
        await invalidateRetainedConversations(client, mailboxId, "all");
      });
    };
    try {
      await render([row]);
      expect(container.textContent).toContain("original unread INBOX");
      expect(read).not.toHaveBeenCalled();

      await render(null);
      expect(container.textContent).toContain("original unread INBOX");
      expect(read).not.toHaveBeenCalled();

      await render([]);
      await vi.waitFor(() => {
        expect(container.textContent).toBe("reply read INBOX");
      });
      expect(read).toHaveBeenCalledWith(
        {
          conversations: [{ anchorMessageId: row.id, threadId: row.threadId }],
          mailboxId,
        },
        expect.anything()
      );

      read.mockRejectedValue(new Error("Temporary provider failure"));
      await refresh();
      expect(container.textContent).toBe("reply read INBOX");

      read.mockResolvedValue({
        conversations: [{ row: null, threadId: row.threadId }],
      });
      await refresh();
      await vi.waitFor(() => {
        expect(container.querySelector("li")).toBeNull();
      });

      await render([row], "second visit");
      expect(container.textContent).toContain("original unread INBOX");
      await render([], "third visit");
      expect(container.querySelector("li")).toBeNull();
    } finally {
      act(() => {
        root.unmount();
      });
      client.clear();
      read.mockReset();
    }
  });

  test("drops retained conversations immediately on spam or trash and restores them on rollback", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    const read = vi.mocked(rpc.mail.listConversationRows);
    const inboxRow: MessageListItem = {
      id: "important-msg",
      isImportant: true,
      isUnread: false,
      labelIds: ["INBOX"],
      threadId: "important-thread",
      threadIsImportant: true,
    };
    const importantKey = getMessagesQueryKey(mailboxId, "important");
    const unsubscribe = new QueryObserver(client, {
      initialData: { pageParams: [undefined], pages: [] },
      queryKey: importantKey,
      staleTime: Infinity,
    }).subscribe(() => {});
    const render = async (messages: MessageListItem[]) => {
      await act(async () => {
        await Promise.resolve();
        root.render(
          <QueryClientProvider client={client}>
            <FilteredList
              mailbox="important"
              pages={[{ messages }]}
              scopeKey="important-visit"
            />
          </QueryClientProvider>
        );
      });
    };
    try {
      await render([inboxRow]);
      expect(container.textContent).toContain("important-msg");

      seedRetainedConversationIfFiltered(client, importantKey, inboxRow, {
        ...inboxRow,
        labelIds: ["SPAM"],
      });
      await render([]);
      expect(container.querySelector("li")).toBeNull();
      expect(read).not.toHaveBeenCalled();

      await act(async () => {
        client.setQueryData(
          ["mail-retained-conversation", mailboxId, inboxRow.threadId],
          { ...inboxRow, labelIds: ["TRASH"] }
        );
        await Promise.resolve();
      });
      await vi.waitFor(() => {
        expect(container.querySelector("li")).toBeNull();
      });

      await act(async () => {
        client.setQueryData(
          ["mail-retained-conversation", mailboxId, inboxRow.threadId],
          inboxRow
        );
        await Promise.resolve();
      });
      await vi.waitFor(() => {
        expect(container.textContent).toContain("important-msg");
      });
    } finally {
      unsubscribe();
      act(() => {
        root.unmount();
      });
      client.clear();
      read.mockReset();
    }
  });

  test("drops conversations leaving spam or trash during filtered search", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    const read = vi.mocked(rpc.mail.listConversationRows);
    const unsubscribes: (() => void)[] = [];
    const render = async ({
      mailbox,
      messages,
      scopeKey,
      searchQuery,
    }: {
      mailbox: MailboxCategory;
      messages: MessageListItem[];
      scopeKey: string;
      searchQuery: string;
    }) => {
      await act(async () => {
        await Promise.resolve();
        root.render(
          <QueryClientProvider client={client}>
            <FilteredList
              mailbox={mailbox}
              pages={[{ messages }]}
              scopeKey={scopeKey}
              searchQuery={searchQuery}
            />
          </QueryClientProvider>
        );
      });
    };
    try {
      const spamSearchKey = getMessagesQueryKey(mailboxId, "spam", "invoice");
      unsubscribes.push(
        new QueryObserver(client, {
          initialData: { pageParams: [undefined], pages: [] },
          queryKey: spamSearchKey,
          staleTime: Infinity,
        }).subscribe(() => {})
      );
      const spamRow: MessageListItem = {
        id: "spam-msg",
        labelIds: ["SPAM"],
        threadId: "spam-thread",
      };
      await render({
        mailbox: "spam",
        messages: [spamRow],
        scopeKey: "spam-search",
        searchQuery: "invoice",
      });
      expect(container.textContent).toContain("spam-msg");
      seedRetainedConversationIfFiltered(client, spamSearchKey, spamRow, {
        ...spamRow,
        labelIds: ["INBOX"],
      });
      await render({
        mailbox: "spam",
        messages: [],
        scopeKey: "spam-search",
        searchQuery: "invoice",
      });
      expect(container.querySelector("li")).toBeNull();

      const trashSearchKey = getMessagesQueryKey(mailboxId, "trash", "receipt");
      unsubscribes.push(
        new QueryObserver(client, {
          initialData: { pageParams: [undefined], pages: [] },
          queryKey: trashSearchKey,
          staleTime: Infinity,
        }).subscribe(() => {})
      );
      const trashRow: MessageListItem = {
        id: "trash-msg",
        labelIds: ["TRASH"],
        threadId: "trash-thread",
      };
      await render({
        mailbox: "trash",
        messages: [trashRow],
        scopeKey: "trash-search",
        searchQuery: "receipt",
      });
      expect(container.textContent).toContain("trash-msg");
      seedRetainedConversationIfFiltered(client, trashSearchKey, trashRow, {
        ...trashRow,
        labelIds: ["INBOX"],
      });
      await render({
        mailbox: "trash",
        messages: [],
        scopeKey: "trash-search",
        searchQuery: "receipt",
      });
      expect(container.querySelector("li")).toBeNull();
    } finally {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
      act(() => {
        root.unmount();
      });
      client.clear();
      read.mockReset();
    }
  });
});

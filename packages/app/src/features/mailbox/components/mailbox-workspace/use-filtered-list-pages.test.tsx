// @vitest-environment jsdom

import type {
  ListMessagesPageResult,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { invalidateRetainedConversations } from "@quieter/app/lib/mail/retained-conversations";
import { rpc } from "@quieter/app/lib/orpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
  pages,
  scopeKey,
}: {
  pages: ListMessagesPageResult[] | undefined;
  scopeKey: string;
}) => {
  const { filteredPages } = useFilteredListPages({
    isRefreshing: false,
    pages,
    queryKey: getMessagesQueryKey(mailboxId, "unread"),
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
      labelIds: ["TRASH"],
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
        expect(container.textContent).toBe("reply read TRASH");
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
      expect(container.textContent).toBe("reply read TRASH");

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
});

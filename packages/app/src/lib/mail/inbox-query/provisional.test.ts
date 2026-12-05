import type { MessageListItem } from "@quieter/app/lib/mail";
import type { MessagesQueryData } from "@quieter/app/lib/mail/inbox-query/data";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getProvisionalMessagesData } from "@quieter/app/lib/mail/inbox-query/provisional";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "vite-plus/test";

const message = (
  id: string,
  extras: Partial<MessageListItem> = {}
): MessageListItem => ({
  id,
  threadId: `thread-${id}`,
  ...extras,
});

const cacheMessages = (
  client: QueryClient,
  mailbox: "done" | "inbox" | "sent" | "unread",
  messages: MessageListItem[]
) => {
  client.setQueryData<MessagesQueryData>(
    getMessagesQueryKey("mailbox", mailbox),
    {
      pageParams: [undefined],
      pages: [{ messages }],
    }
  );
};

describe(getProvisionalMessagesData, () => {
  test("does not guess when a query needs server-only search semantics", () => {
    const client = new QueryClient();
    cacheMessages(client, "inbox", [
      message("invoice", { subject: "March invoice" }),
    ]);

    expect(
      getProvisionalMessagesData(
        client,
        "mailbox",
        "inbox",
        "invoice before:2025/01/01"
      )
    ).toBeUndefined();
    client.clear();
  });
});

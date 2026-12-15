import type { MessageListItem } from "@quieter/app/lib/mail";
import { describe, expect, test } from "vite-plus/test";

import {
  captureListMessage,
  retainSelectedMessageInList,
} from "./retained-list-message";

describe("restoring a linked message outside the loaded pages", () => {
  const sent: MessageListItem = {
    id: "sent",
    labelIds: ["SENT"],
    threadId: "thread",
  };
  const incoming: MessageListItem = {
    id: "received",
    labelIds: ["INBOX"],
    threadId: "thread",
  };
  const pages = [{ messages: [{ id: "other", threadId: "other" }] }];
  const scopeKey = "mailbox-1";
  const selection = {
    messageId: sent.id,
    pages,
    retainedMessage: captureListMessage(
      [{ messages: [sent] }],
      scopeKey,
      sent.id
    ),
    scopeKey,
    selectedMessage: sent,
    selectedThreadMessages: [sent],
  };

  test("keeps a sent-only conversation out of Inbox and Done", () => {
    expect(
      retainSelectedMessageInList({ ...selection, activeMailbox: "inbox" })
    ).toBe(pages);
    expect(
      retainSelectedMessageInList({ ...selection, activeMailbox: "done" })
    ).toBe(pages);
  });

  test("restores a sent message in Sent and the combined Inbox", () => {
    for (const activeMailbox of ["sent", "inbox-and-sent"] as const) {
      const restored = retainSelectedMessageInList({
        ...selection,
        activeMailbox,
      });
      expect(restored[0].messages.map(({ id }) => id)).toStrictEqual([
        "sent",
        "other",
      ]);
    }
  });

  test("keeps an archived message out of Done while a sibling is in Inbox", () => {
    const archived = { ...sent, labelIds: [] };
    expect(
      retainSelectedMessageInList({
        ...selection,
        activeMailbox: "done",
        selectedMessage: archived,
        selectedThreadMessages: [archived, incoming],
      })
    ).toBe(pages);
  });
});

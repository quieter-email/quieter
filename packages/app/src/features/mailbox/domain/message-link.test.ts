import { mailboxSearchSchema } from "@quieter/app/route-search";
import { describe, expect, test } from "vite-plus/test";

import { resolveMessageMailbox } from "./message-link";

describe("message links", () => {
  const target = {
    mailboxId: "owner",
    messageId: "message",
    threadId: "thread",
  };

  test("keeps an omitted folder distinguishable from an explicit Inbox", () => {
    expect(mailboxSearchSchema.parse(target).mailbox).toBeUndefined();
    expect(
      mailboxSearchSchema.parse({ ...target, mailbox: "inbox" }).mailbox
    ).toBe("inbox");
    expect(mailboxSearchSchema.parse({}).mailbox).toBe("inbox");
    expect(
      mailboxSearchSchema.parse({ ...target, query: "receipt" }).mailbox
    ).toBe("inbox");
  });

  test.each([
    { expected: "sent", labels: ["SENT"] },
    { expected: "trash", labels: ["TRASH", "SENT"] },
    { expected: "spam", labels: ["SPAM", "INBOX"] },
    { expected: "inbox", labels: ["INBOX"] },
    { expected: "done", labels: ["UNREAD"] },
  ])(
    "opens a linked $expected message in its folder",
    ({ labels, expected }) => {
      expect(
        resolveMessageMailbox(
          [{ id: "m", labelIds: labels, threadId: "t" }],
          "m"
        )
      ).toBe(expected);
    }
  );

  test("resolves the selected message within a conversation", () => {
    const messages = [
      { id: "archived", labelIds: [], threadId: "t" },
      { id: "reply", labelIds: ["SENT"], threadId: "t" },
      { id: "incoming", labelIds: ["INBOX"], threadId: "t" },
    ];
    expect(resolveMessageMailbox(messages, "reply")).toBe("sent");
    expect(resolveMessageMailbox(messages, "archived")).toBe("inbox");
  });
});

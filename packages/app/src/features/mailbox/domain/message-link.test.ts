import { mailboxSearchSchema } from "@quieter/app/route-search";
import { describe, expect, test } from "vite-plus/test";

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
});

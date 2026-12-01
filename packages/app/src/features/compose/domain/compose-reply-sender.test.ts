// @vitest-environment jsdom
import { describe, expect, test } from "vite-plus/test";

import { buildComposeDraftFromMessageAction } from "./compose-actions";

const source = {
  bodyHtml: "<p>Hello</p>",
  bodyText: "Hello",
  cc: "Colleague <colleague@partner.test>",
  from: "Customer <customer@client.test>",
  id: "source-message",
  subject: "Question",
  threadId: "source-thread",
  to: "Sales <sales@example.test>",
};

describe("catch-all reply sender", () => {
  test("replies from the addressed domain address and keeps it out of recipients", () => {
    const draft = buildComposeDraftFromMessageAction({
      action: "reply-all",
      currentUserEmail: "*@example.test",
      message: {
        ...source,
        deliveredTo: ["sales@example.test", "orders@example.test"],
        to: `${source.to}, orders@example.test`,
      },
      senderDomain: "example.test",
    });

    expect(draft.senderAddress).toBe("sales@example.test");
    expect(draft.recipients.to).toContain("customer@client.test");
    expect(draft.recipients.cc).toContain("colleague@partner.test");
    expect(
      `${draft.recipients.to} ${draft.recipients.cc}`.toLowerCase()
    ).not.toContain("sales@example.test");
    expect(draft.recipients.cc).not.toContain("orders@example.test");
  });

  test("keeps the original From address when replying to sent mail", () => {
    const draft = buildComposeDraftFromMessageAction({
      action: "reply",
      currentUserEmail: "*@example.test",
      message: {
        ...source,
        direction: "outbound",
        from: "Sales <sales@example.test>",
        replyTo: "sales@example.test",
        to: "Support <support@example.test>",
      },
      senderDomain: "example.test",
    });

    expect(draft.senderAddress).toBe("sales@example.test");
    expect(draft.recipients.to).toContain("support@example.test");
  });

  test("leaves the sender unset for mailboxes without a sending domain", () => {
    const draft = buildComposeDraftFromMessageAction({
      action: "reply",
      currentUserEmail: "support@example.test",
      message: source,
    });

    expect(draft.senderAddress).toBeUndefined();
  });
});

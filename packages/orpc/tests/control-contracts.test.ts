import type { MessageListItem } from "@quieter/mail/messages";
import { describe, expect, test } from "vite-plus/test";

import {
  controlContracts,
  controlMailMessageSchema,
  toControlMailMessage,
} from "../src/control/contracts";

describe("management runtime contracts", () => {
  test("preserves enriched mail and binds its source link without retaining credential metadata", () => {
    const message: MessageListItem = {
      attachments: [
        {
          attachmentId: "attachment-a",
          fileName: "notes.txt",
          mimeType: "text/plain",
          size: 20,
        },
      ],
      baseRevision: "revision-a",
      bcc: "hidden@example.test",
      bodyHtml: "<p>Current message</p>",
      bodyText: "Current message",
      cc: "colleague@example.test",
      draftAnchor: {
        seededBy: "reply",
        sourceMessageHeaderId: "<source@example.test>",
        sourceMessageId: "message-original",
        sourceThreadId: "thread-original",
      },
      draftId: "draft-a",
      from: "Sender <sender@example.test>",
      id: "message/a?b",
      inReplyTo: "<source@example.test>",
      inlineImages: [
        {
          attachmentId: "image-a",
          contentId: "inline-a",
          fileName: "image.png",
          mimeType: "image/png",
          size: 12,
        },
      ],
      isImportant: true,
      isUnread: true,
      labelIds: ["label-a"],
      messageHeaderId: "<message@example.test>",
      receivedAt: "2026-11-16T10:00:00Z",
      references: "<source@example.test>",
      replyTo: "reply@example.test",
      senderAvatarUrls: {
        dark: "https://example.test/dark.png",
        light: "https://example.test/light.png",
      },
      subject: "Representative message",
      threadAttachmentCount: 1,
      threadAttachmentNames: ["notes.txt"],
      threadId: "thread/a?b",
      threadIsImportant: true,
      threadLabelIds: ["label-thread"],
      threadMessageCount: 3,
      to: "recipient@example.test",
      unsubscribeMailto: "mailto:unsubscribe@example.test",
      unsubscribeStatus: "requested",
      unsubscribeUrl: "https://example.test/unsubscribe",
    };
    const internal = {
      ...message,
      accessToken: "must-not-leak",
      apiSource: {
        canCreateMailbox: true,
        canManageMailbox: true,
        includedInMailbox: false,
        organizationId: "private-internal-row",
        senderAddress: "sender@example.test",
        senderMailboxId: null,
      },
      encryptedRefreshToken: "must-not-leak",
      unsubscribeKey: "private-action-key",
    };
    const result = toControlMailMessage({
      mailboxId: "mailbox/a?b",
      message: internal,
    });
    expect(result).toMatchObject(message);
    expect(result).not.toHaveProperty("accessToken");
    expect(result).not.toHaveProperty("encryptedRefreshToken");
    expect(result).not.toHaveProperty("apiSource");
    expect(result).not.toHaveProperty("unsubscribeKey");
    const link = new URL(result.source.href, "https://app.example.test");
    expect(link.searchParams.get("mailboxId")).toBe(result.source.mailboxId);
    expect(link.searchParams.get("threadId")).toBe(result.threadId);
    expect(link.searchParams.get("messageId")).toBe(result.id);
    expect(link.origin).toBe("https://app.example.test");
  });

  test("keeps private source and credential fields out of read results", () => {
    const result = controlContracts["calendar.accounts"].output.parse({
      accounts: [
        {
          email: "owner@example.test",
          id: "account-a",
          mailboxId: "mailbox-a",
          name: "My calendar",
          provider: "google_calendar",
          refreshToken: "must-not-leak",
          status: "connected",
        },
      ],
      privateDatabaseRow: { userId: "another-user" },
    });
    expect(result.accounts[0]).toMatchObject({
      id: "account-a",
      mailboxId: "mailbox-a",
      status: "connected",
    });
    expect(result.accounts[0]).not.toHaveProperty("refreshToken");
    expect(result.accounts[0]).not.toHaveProperty("provider");
    expect(result).not.toHaveProperty("privateDatabaseRow");
    expect(
      controlMailMessageSchema.safeParse({ id: "message", threadId: "thread" })
        .success
    ).toBeFalsy();
  });
});

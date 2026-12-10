import { managedMailMessage } from "@quieter/database/schema";
import { buildMimeMessage } from "@quieter/mail/compose/mime";
import { getTableColumns } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { getAuthorizedManagedMailbox } from "../src/mailbox/access";
import { saveManagedDraft } from "../src/managed-mail/messages/drafts";
import type { readRawMailObject } from "../src/managed-mail/messages/raw-object";

const fixture = vi.hoisted(() => ({
  access: vi.fn<typeof getAuthorizedManagedMailbox>(),
  query: vi.fn<(sql: string) => Promise<{ rows: unknown[][] }>>(),
  readObject: vi.fn<typeof readRawMailObject>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The proxy serves stored draft state without a live mailbox.
vi.mock("@quieter/database/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const database = drizzle(fixture.query);
  return {
    db: Object.assign(database, {
      transaction: async <Result>(
        run: (transaction: typeof database) => Promise<Result>
      ) => await run(database),
    }),
  };
});

vi.mock(import("../src/mailbox/access"), () => ({
  getAuthorizedManagedMailbox: fixture.access,
}));

vi.mock(import("../src/managed-mail/messages/raw-object"), () => ({
  readRawMailObject: fixture.readObject,
}));

const mailboxId = "mailbox";
const userId = "owner";
const sender = "sender@example.test";
const to = "recipient@example.test";
const draft = {
  attachments: [],
  bodyHtml: "<p></p>",
  bodyText: "Hello <team>\nNext line\n\nAnother paragraph",
  inlineImages: [],
  localId: "compose-draft",
  recipients: { bcc: "", cc: "", to },
  saveStatus: "idle",
  subject: "Work in progress",
  updatedAt: 0,
};
const stored = {
  bodyHtml: draft.bodyHtml,
  bodyText: draft.bodyText,
  id: "existing-message",
  threadId: "existing-message",
  to,
  updatedAt: new Date("2026-01-01T10:00:00Z"),
};

describe(saveManagedDraft, () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.access.mockResolvedValue({
      contentRevision: 0,
      displayName: null,
      emailAddress: sender,
      id: mailboxId,
      mailChangeVersion: null,
      organizationId: "org",
      ownerUserId: userId,
      provider: "managed",
      role: "manager",
    });
    // oxlint-disable-next-line eslint/require-await -- The proxy returns the stored row without I/O.
    fixture.query.mockImplementation(async (sql) => {
      if (sql.includes('from "managedMailMessage"')) {
        const values = new Map(Object.entries(stored));
        const row = sql.includes("for update")
          ? [stored.id]
          : Object.keys(getTableColumns(managedMailMessage)).map((key) =>
              values.get(key)
            );
        return { rows: [row] };
      }
      return { rows: [] };
    });
  });

  test("replays a pre-deploy plain-text draft creation", async () => {
    const raw = [
      `From: sender <${sender}>`,
      `To: ${to}`,
      `Reply-To: ${sender}`,
      `Subject: ${draft.subject}`,
      "MIME-Version: 1.0",
      'Content-Type: multipart/alternative; boundary="draft"',
      "",
      "--draft",
      "Content-Type: text/plain; charset=utf-8",
      "",
      stored.bodyText.replaceAll("\n", "\r\n"),
      "--draft",
      "Content-Type: text/html; charset=utf-8",
      "",
      stored.bodyHtml,
      "--draft--",
      "",
    ].join("\r\n");
    fixture.readObject.mockResolvedValue(new TextEncoder().encode(raw));

    await expect(
      saveManagedDraft({ draft, mailboxId, userId })
    ).resolves.toMatchObject({
      baseRevision: stored.updatedAt.toISOString(),
      messageId: stored.id,
    });
  });

  test("rejects a creation replay that changes the authored HTML", async () => {
    const raw = await buildMimeMessage(
      { ...draft, bodyHtml: "<p>Earlier copy</p>" },
      {
        from: { address: sender, name: "sender" },
        replyTo: sender,
      }
    );
    fixture.readObject.mockResolvedValue(new TextEncoder().encode(raw));

    await expect(
      saveManagedDraft({ draft, mailboxId, userId })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      data: { draftConflict: true },
    });
  });
});

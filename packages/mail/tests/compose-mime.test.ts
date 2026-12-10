import PostalMime, { decodeWords } from "postal-mime";
import { describe, expect, test, vi } from "vite-plus/test";

import { buildMimeMessage } from "../src/compose/mime";
import { composeDraftInputSchema } from "../src/compose/schema";
import { resolveMailSender } from "../src/compose/sender";
import { assertRawMailSender, parseRawMailMessage } from "../src/raw-message";

const draft = {
  attachments: [],
  bodyHtml: "<p>Hello</p>",
  bodyText: "Hello",
  inlineImages: [],
  localId: "local-message",
  recipients: {
    bcc: "hidden@example.com",
    cc: "",
    to: "recipient@example.com",
  },
  saveStatus: "idle",
  subject: "Managed message",
  updatedAt: 0,
};

describe(buildMimeMessage, () => {
  test("uses the chosen mailbox address for sender identity and replies", async () => {
    const address = "sales@example.test";
    const message = await buildMimeMessage(draft, {
      from: resolveMailSender(
        { displayName: "Team", emailAddress: "*@example.test" },
        undefined,
        address
      ),
      messageId: "<outbound@example.test>",
      replyTo: address,
    });
    const parsed = await parseRawMailMessage(message);
    await expect(assertRawMailSender(message, parsed.from)).resolves.toBe(
      address
    );
    expect(parsed).toMatchObject({
      messageHeaderId: "<outbound@example.test>",
      replyTo: address,
    });
  });

  test("rejects structural and oversized custom headers", () => {
    for (const header of [
      { name: "sUbJeCt", value: "override" },
      { name: "X-Long", value: "x".repeat(999) },
    ]) {
      expect(
        composeDraftInputSchema.safeParse({ ...draft, headers: [header] })
          .success
      ).toBeFalsy();
    }
  });

  test("preserves custom header names and Unicode values", async () => {
    const headers = [
      { name: `X${"a".repeat(127)}`, value: "value" },
      { name: "X-UTF8", value: `${"a".repeat(35)}ü${"漢字".repeat(80)}` },
    ];
    const message = await buildMimeMessage({ ...draft, headers });
    const parsed = await PostalMime.parse(message);
    for (const header of headers) {
      expect(
        decodeWords(
          parsed.headers.find((item) => item.key === header.name.toLowerCase())
            ?.value ?? ""
        )
      ).toBe(header.value);
    }
    expect(
      message.split("\r\n").every((line) => Buffer.byteLength(line) <= 998)
    ).toBeTruthy();
  });

  test.each([
    "",
    "<p></p>",
    "<style>p{margin:0}</style><p></p>",
    "<p>&nbsp;</p>",
    "<p>&#8203;</p>",
  ])("converts plain text when the authored HTML is %j", async (bodyHtml) => {
    const bodyText = "Hello <team>\nNext line\n \t\nSecond paragraph & more";
    const htmlTransform = vi.fn<(html: string) => string>((html) => html);
    const message = await buildMimeMessage(
      { ...draft, bodyHtml, bodyText },
      { from: "sender@example.test", htmlTransform }
    );
    const parsed = await parseRawMailMessage(message);

    expect(parsed.bodyText).toContain(bodyText);
    expect(parsed.bodyHtml).toContain(
      "<p>Hello &lt;team&gt;<br>Next line</p><p>Second paragraph &amp; more</p>"
    );
    expect(htmlTransform).not.toHaveBeenCalled();
  });

  test("preserves indentation, tabs, and aligned columns in synthesized plain-text HTML", async () => {
    const bodyText = "  Name    Count\n    nested value\n\ttabbed";
    const message = await buildMimeMessage(
      { ...draft, bodyHtml: "", bodyText },
      { from: "sender@example.test" }
    );
    const parsed = await parseRawMailMessage(message);

    expect(parsed.bodyText).toContain(bodyText.trim());
    expect(parsed.bodyHtml).toContain(
      "<p>&nbsp;&nbsp;Name &nbsp;&nbsp;&nbsp;Count<br>&nbsp;&nbsp;&nbsp;&nbsp;nested value<br>&nbsp;&nbsp;&nbsp;&nbsp;tabbed</p>"
    );
  });

  test("generates readable plain text from authored HTML", async () => {
    const message = await buildMimeMessage(
      {
        ...draft,
        bodyHtml:
          "<style>p{margin:0}</style><p>Hello &amp; welcome<br>Next line</p><p>Reply <strong>today</strong>.</p>",
        bodyText: "",
      },
      { from: "sender@example.test" }
    );
    const parsed = await parseRawMailMessage(message);

    expect(parsed.bodyText).toContain(
      "Hello & welcome\nNext line\n\nReply today."
    );
    expect(parsed.bodyHtml).toContain("<strong>today</strong>");
  });

  test.each([
    [
      '<a href="https://example.test/confirm">Confirm</a>',
      "Confirm [https://example.test/confirm]",
    ],
    [
      '<a href="https://example.test/confirm">https://example.test/confirm</a>',
      "https://example.test/confirm",
    ],
    ["<table><tr><td>A</td><td>B</td></tr></table>", "A\nB"],
    ["<p>Hi\n   there</p>", "Hi there"],
    ["<template>Hidden content</template><p>Hello</p>", "Hello"],
    [`<p>A${" ".repeat(60_000)}B</p>`, "A B"],
  ])(
    "renders the expected plain text for case %#",
    async (bodyHtml, bodyText) => {
      const raw = await buildMimeMessage(
        { ...draft, bodyHtml, bodyText: "" },
        { from: "sender@example.test" }
      );

      const parsed = await parseRawMailMessage(raw);
      expect(parsed.bodyText).toBe(bodyText);
    }
  );

  test.each([
    "<p>Formatted body</p>",
    '<img src="cid:pic@example.test" alt="Pic">',
  ])("transforms authored HTML %j", async (bodyHtml) => {
    const message = await buildMimeMessage(
      { ...draft, bodyHtml },
      {
        from: "sender@example.test",
        htmlTransform: (html) =>
          `${html}<img src="https://example.test/open" alt="">`,
      }
    );

    const parsed = await parseRawMailMessage(message);
    expect(parsed.bodyHtml).toContain("https://example.test/open");
  });

  test("keeps authored HTML when a plain-text alternative is also present", async () => {
    const message = await buildMimeMessage(
      {
        ...draft,
        bodyHtml: "<p>Authored</p><blockquote>Quoted</blockquote>",
        bodyText: "Plain only",
      },
      { from: "sender@example.test" }
    );
    const parsed = await parseRawMailMessage(message);
    expect(parsed.bodyHtml).toContain("Authored");
    expect(parsed.bodyHtml).toContain("<blockquote>Quoted</blockquote>");
    expect(parsed.bodyHtml).not.toContain("Plain only");
  });

  test("keeps an image-only HTML body beside a plain-text alternative", async () => {
    const message = await buildMimeMessage(
      {
        ...draft,
        bodyHtml: '<p><img src="cid:pic@example.test" alt="Pic"></p>',
        bodyText: "Plain caption",
      },
      { from: "sender@example.test" }
    );
    const parsed = await parseRawMailMessage(message);
    expect(parsed.bodyHtml).toContain("cid:pic@example.test");
    expect(parsed.bodyHtml).not.toContain("Plain caption");
  });

  test("rejects injected MIME types and prevents injected filename headers", async () => {
    const attachment = {
      file: new File(["content"], 'report"\r\nX-Injected: yes.txt'),
      id: "attachment",
      isInline: false,
      mimeType: "text/plain",
      name: 'report"\r\nX-Injected: yes.txt',
      size: 7,
    };
    expect(
      composeDraftInputSchema.safeParse({
        ...draft,
        attachments: [
          { ...attachment, mimeType: "text/plain\r\nX-Injected: yes" },
        ],
      }).success
    ).toBeFalsy();
    const message = await buildMimeMessage({
      ...draft,
      attachments: [attachment],
    });
    expect(message).not.toContain("\r\nX-Injected:");
    const parsed = await PostalMime.parse(message, {
      attachmentEncoding: "utf8",
    });
    expect(parsed.attachments[0]?.content).toBe("content");
  });
});

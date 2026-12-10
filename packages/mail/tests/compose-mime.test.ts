import PostalMime, { decodeWords } from "postal-mime";
import { describe, expect, test } from "vite-plus/test";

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

  test("puts a plain-text-only body into the HTML part", async () => {
    const bodyText = "Hello <team>\nNext line\n\nSecond paragraph & more";
    const message = await buildMimeMessage(
      { ...draft, bodyHtml: "", bodyText },
      { from: "sender@example.test" }
    );
    const parsed = await parseRawMailMessage(message);
    expect(parsed.bodyText).toContain("Hello <team>");
    expect(parsed.bodyText).toContain("Second paragraph & more");
    expect(parsed.bodyHtml).toContain("Hello &lt;team&gt;");
    expect(parsed.bodyHtml).toContain("Next line");
    expect(parsed.bodyHtml).toContain("<br>");
    expect(parsed.bodyHtml).toContain("Second paragraph &amp; more");
    expect(parsed.bodyHtml).not.toContain("<team>");
    expect(parsed.bodyHtml).not.toBe("<p></p>");

    const roundTrip = await buildMimeMessage(
      { ...draft, bodyHtml: "<p></p>", bodyText },
      { from: "sender@example.test" }
    );
    const stored = await parseRawMailMessage(roundTrip);
    expect(stored.bodyHtml).toContain("Hello &lt;team&gt;");
    expect(stored.bodyHtml).not.toBe("<p></p>");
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

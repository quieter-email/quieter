// @vitest-environment jsdom
import {
  clearMailHtmlCaches,
  getCalendarLink,
  linkifyText,
  renderEmailHtml,
  splitQuotedText,
} from "@quieter/app/features/message-thread/domain/mail-html";
import { describe, expect, test } from "vite-plus/test";

describe("calendar links", () => {
  test("rejects unsupported, spoofed, and unsafe links", () => {
    expect(
      getCalendarLink("https://example.com/calendar/event?eid=event-id")
    ).toBeNull();
    expect(
      getCalendarLink(
        "https://calendar.google.com.evil.example/calendar/event?eid=event-id"
      )
    ).toBeNull();
    expect(getCalendarLink("javascript:alert(1)")).toBeNull();
  });
});

describe("email rendering", () => {
  test("checks plain text without changing the rich HTML render of the same body", () => {
    const html = "<p>First<br>second</p><p>Third</p>";
    expect(
      renderEmailHtml({
        html,
        shouldLoadImages: false,
        text: "First second Third",
        theme: "light",
      }).kind
    ).toBe("text");
    const result = renderEmailHtml({
      html,
      shouldLoadImages: false,
      text: "Different plain alternative",
      theme: "light",
    });
    expect(
      result.kind === "html" && result.mail.cloneDocument().querySelector("br")
    ).toBeInstanceOf(HTMLBRElement);
  });

  test("treats unstyled client wrappers as plain text but keeps presentational HTML", () => {
    for (const [html, kind] of [
      [
        '<div dir="ltr">Hello<div class="gmail_signature" data-smartmail="gmail_signature">there</div></div>',
        "text",
      ],
      ['<div dir="rtl">Hello there</div>', "html"],
      ['<div style="color:red">Hello there</div>', "html"],
      ["<b>Hello</b> there", "html"],
    ]) {
      expect(
        renderEmailHtml({
          html,
          shouldLoadImages: false,
          text: "Hello there",
          theme: "light",
        }).kind
      ).toBe(kind);
    }
  });

  test("treats a Gmail reply as plain text when its quote matches the text part", () => {
    const html = `<div dir="ltr">Sounds good</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Mon, Dec 1, 2026 at 5:55 PM Sam &lt;<a href="mailto:sam@example.com" target="_blank">sam@example.com</a>&gt; wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex"><div dir="ltr">Allo<blockquote class="gmail_quote" style="margin:0px">Older</blockquote></div></blockquote></div>`;
    const text =
      "Sounds good\r\n\r\nOn Mon, Dec 1, 2026 at 5:55 PM Sam <sam@example.com>\r\nwrote:\r\n\r\n> Allo\r\n>> Older\r\n>\r\n";
    expect(
      renderEmailHtml({ html, shouldLoadImages: false, text, theme: "light" })
        .kind
    ).toBe("text");
    expect(
      renderEmailHtml({
        html: html.replace("Allo", "<b>Allo</b>"),
        shouldLoadImages: false,
        text,
        theme: "light",
      }).kind
    ).toBe("html");
    const split = splitQuotedText(text);
    expect(split.body).toBe("Sounds good");
    expect(split.quoted).toMatch(/^On Mon[\s\S]*wrote:\n\nAllo\n> Older$/u);
  });

  test("links web and email addresses in plain text", () => {
    expect(
      linkifyText("Mail sam@example.com. Or https://example.com/a.").filter(
        (segment) => segment.kind === "link"
      )
    ).toMatchObject([
      { href: "mailto:sam@example.com", value: "sam@example.com" },
      { href: "https://example.com/a", value: "https://example.com/a" },
    ]);
  });

  test("only collapses a trailing quote that follows a reply", () => {
    expect(splitQuotedText("> only a quote\n> here").quoted).toBeUndefined();
    expect(
      splitQuotedText("> inline question\nMy answer\n\nThanks").quoted
    ).toBeUndefined();
    expect(splitQuotedText("Thanks!\n\n> earlier")).toMatchObject({
      body: "Thanks!",
      quoted: "earlier",
    });
    expect(
      splitQuotedText("Hi Sam,\n\nJoin the call at noon:\n> Got a link?")
    ).toMatchObject({
      body: "Hi Sam,\n\nJoin the call at noon:",
      quoted: "Got a link?",
    });
    expect(
      splitQuotedText("Sure\n\nOn 12/1/26 5:55 PM, Sam wrote:\n> Lunch?")
    ).toMatchObject({ body: "Sure" });
    expect(
      renderEmailHtml({
        html: '<div>Thanks</div><div class="gmail_quote">earlier</div>',
        shouldLoadImages: false,
        text: "Thanks earlier",
        theme: "light",
      }).kind
    ).toBe("html");
  });

  test("enforces resource, link, and CSS sanitization policies on repeated renders", () => {
    const html = `
      <style>
        :host { display:none }
        @media (prefers-color-scheme: dark) { p { color: white } }
      </style>
      <iframe src="https://sender.example/embed"></iframe>
      <img width="1" height="1" src="https://sender.example/pixel">
      <img src="cid:Photo%40Sender" onerror="alert(1)">
      <img src="cid:%00" data-quieter-cid="forged">
      <img src="https://sender.example/photo" referrerpolicy="unsafe-url">
      <p style="color:red;behavior:url(https://sender.example/legacy);width:expression(1);background:url(cid:wide)">Hello http://[</p>
      <a href="https://calendar.google.com/calendar/event?eid=invite">Invite</a>
    `;
    for (const shouldLoadImages of [false, true]) {
      const options = { html, shouldLoadImages, theme: "light" } as const;
      const result = renderEmailHtml(options);
      if (result.kind !== "html") {
        throw new Error("Expected an HTML message");
      }
      expect(result.mail.hasBlockedImages).toBe(!shouldLoadImages);
      expect(result.mail.referencedContentIds).toStrictEqual([
        "photo@sender",
        "wide",
      ]);
      expect(result.mail.calendarLinks).toMatchObject([
        {
          href: "https://calendar.google.com/calendar/event?eid=invite",
        },
      ]);
      expect(result.mail.requiresInlineImageRender).toBeTruthy();
      const node = result.mail.cloneDocument();
      expect(
        node.querySelector(
          "iframe, [onerror], [width='1'], [data-quieter-cid='forged']"
        )
      ).toBeNull();
      expect(
        node
          .querySelector("img[data-quieter-cid='photo@sender']")
          ?.getAttribute("referrerpolicy")
      ).toBe("no-referrer");
      expect(node.querySelector("img[src^='https:']") !== null).toBe(
        shouldLoadImages
      );
      expect(node.querySelector("p a")).toBeNull();
      expect(node.querySelector("a")?.getAttribute("rel")).toBe(
        "noopener noreferrer"
      );
      expect(node.querySelector("a")?.getAttribute("target")).toBe("_blank");
      expect(node.querySelector("p")?.getAttribute("style")).toBe("color:red");
      expect(node.querySelector("style + style")?.textContent).toContain(
        "max-color"
      );
      expect(node.querySelector("style + style")?.textContent).not.toContain(
        ":host"
      );
      node.replaceChildren();
      expect(renderEmailHtml(options)).toMatchObject({
        kind: "html",
        mail: result.mail,
      });
      expect(result.mail.cloneDocument().querySelector("p")?.textContent).toBe(
        "Hello http://["
      );
    }
  });

  test("substitutes blob inline image URLs inside CSS when rendering uncached", () => {
    const resolved = renderEmailHtml({
      html: `<p style="background:url(cid:wide)">Styled</p>`,
      inlineImageUrls: new Map([["wide", "blob:https://quieter.example/1"]]),
      shouldLoadImages: false,
      theme: "light",
    });
    if (resolved.kind !== "html") {
      throw new Error("Expected an HTML message");
    }
    expect(
      resolved.mail.cloneDocument().querySelector("p")?.getAttribute("style")
    ).toContain("blob:https://quieter.example/1");
  });

  test("evicts cached render documents when mail HTML caches are cleared", () => {
    const options = {
      html: "<p>Private content</p>",
      shouldLoadImages: false,
      theme: "light",
    } as const;
    const first = renderEmailHtml(options);
    clearMailHtmlCaches();
    const second = renderEmailHtml(options);
    if (first.kind !== "html" || second.kind !== "html") {
      throw new Error("Expected HTML messages");
    }
    expect(second.mail).not.toBe(first.mail);
  });

  test("replays blocked-image and CID checks for a CSS cache hit in another email", () => {
    const style =
      "background:url(https://sender.example/background);list-style-image:url(cid:bullet)";
    for (const label of ["First", "Second"]) {
      const result = renderEmailHtml({
        html: `<p style="${style}">${label}</p>`,
        shouldLoadImages: false,
        theme: "light",
      });
      expect(result).toMatchObject({
        kind: "html",
        mail: {
          hasBlockedImages: true,
          referencedContentIds: ["bullet"],
          requiresInlineImageRender: true,
        },
      });
    }
  });
});

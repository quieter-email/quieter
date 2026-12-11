import { html as htmlNamespaces, parseFragment } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

const formattingTags = new Set([
  "a",
  "b",
  "blockquote",
  "code",
  "del",
  "em",
  "i",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "strike",
  "strong",
  "u",
  "ul",
]);
const hiddenTags = new Set(["script", "style", "template", "title"]);
const linkProtocols = new Set(["http:", "https:", "mailto:"]);

export const getComposeLink = (
  node: DefaultTreeAdapterMap["element"]
): URL | null => {
  const href = node.attrs.find(({ name }) => name === "href")?.value;
  const url = href === undefined ? null : URL.parse(href);
  return url && linkProtocols.has(url.protocol) ? url : null;
};

export const sanitizeSnippetHtml = (html: string): string | null => {
  const fragment = parseFragment(html, { scriptingEnabled: false });
  const pending: (DefaultTreeAdapterMap["childNode"] | string)[] =
    fragment.childNodes.toReversed();
  const output: string[] = [];
  let hasText = false;

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node === "string") {
      output.push(node);
      continue;
    }
    if ("value" in node) {
      output.push(
        node.value
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
      );
      hasText ||= node.value.trim() !== "";
      continue;
    }
    if (
      !("tagName" in node) ||
      node.namespaceURI !== htmlNamespaces.NS.HTML ||
      hiddenTags.has(node.tagName)
    ) {
      continue;
    }

    const tag = node.tagName;
    if (tag === "br" || tag === "hr") {
      output.push(`<${tag}>`);
      continue;
    }
    if (formattingTags.has(tag)) {
      let attributes = "";
      if (tag === "a") {
        const url = getComposeLink(node);
        if (url) {
          attributes = ` href="${url.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;
        }
      } else if (tag === "ol") {
        const start = node.attrs.find(({ name }) => name === "start")?.value;
        if (start !== undefined && /^-?\d{1,9}$/u.test(start)) {
          attributes = ` start="${start}"`;
        }
      }

      output.push(`<${tag}${attributes}>`);
      pending.push(`</${tag}>`);
    }
    for (const child of node.childNodes.toReversed()) {
      pending.push(child);
    }
  }

  return hasText ? output.join("") : null;
};

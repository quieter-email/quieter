import { parseFragment, serialize } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

import { getVisibleHtmlText } from "./snippet-variables";

const hiddenTags = new Set([
  "noframes",
  "script",
  "style",
  "template",
  "title",
]);

const visibleMediaTags = new Set([
  "audio",
  "canvas",
  "embed",
  "hr",
  "iframe",
  "img",
  "object",
  "picture",
  "svg",
  "table",
  "video",
]);

const INVISIBLE_TEXT_REGEX = /[\s\u00A0\u200B-\u200D\u2060\uFEFF]+/gu;

export const escapeComposeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const TAB_WIDTH = 4;

const formatComposeHtmlLine = (line: string): string =>
  escapeComposeHtml(line)
    .replaceAll("\t", "&nbsp;".repeat(TAB_WIDTH))
    .replace(/^ +/u, (spaces) => "&nbsp;".repeat(spaces.length))
    .replace(/ +$/u, (spaces) => "&nbsp;".repeat(spaces.length))
    .replaceAll(
      / {2,}/gu,
      (spaces) => ` ${"&nbsp;".repeat(spaces.length - 1)}`
    );

export const textToComposeBodyHtml = (value: string): string => {
  const lines = value.split(/\r?\n/gu);
  let start = 0;
  while (start < lines.length && (lines[start]?.trim() ?? "") === "") {
    start += 1;
  }
  let end = lines.length;
  while (end > start && (lines[end - 1]?.trim() ?? "") === "") {
    end -= 1;
  }
  if (start === end) {
    return "";
  }
  const paragraphs: string[][] = [[]];
  for (const line of lines.slice(start, end)) {
    if (line.trim() === "") {
      if ((paragraphs.at(-1)?.length ?? 0) > 0) {
        paragraphs.push([]);
      }
    } else {
      paragraphs.at(-1)?.push(formatComposeHtmlLine(line));
    }
  }
  return paragraphs
    .map((paragraph) => `<p>${paragraph.join("<br>")}</p>`)
    .join("");
};

const hasVisibleMediaElement = (
  nodes: readonly DefaultTreeAdapterMap["childNode"][]
): boolean => {
  const stack = [...nodes];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!("tagName" in node) || hiddenTags.has(node.tagName)) {
      continue;
    }
    if (visibleMediaTags.has(node.tagName)) {
      return true;
    }
    if ("childNodes" in node) {
      stack.push(...node.childNodes);
    }
  }
  return false;
};

export const composeHtmlHasVisibleContent = (html: string): boolean => {
  if (html.trim() === "") {
    return false;
  }
  const fragment = parseFragment(html, { scriptingEnabled: false });
  if (hasVisibleMediaElement(fragment.childNodes)) {
    return true;
  }
  return (
    getVisibleHtmlText(fragment.childNodes).replaceAll(
      INVISIBLE_TEXT_REGEX,
      ""
    ) !== ""
  );
};

const HIDDEN_STYLE =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?%?)\s*(?:!important\s*)?(?:;|$)/iu;

export const readComposeQuote = (
  html: string
): { html: string; media: boolean; text: string } => {
  const fragment = parseFragment(html, { scriptingEnabled: false });
  // The editor drops hiding attributes on import, which would reveal hidden text on the first edit.
  const pending: DefaultTreeAdapterMap["parentNode"][] = [fragment];
  let removed = false;
  for (let parent = pending.pop(); parent; parent = pending.pop()) {
    const count = parent.childNodes.length;
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!("tagName" in node)) {
        return true;
      }
      if (
        hiddenTags.has(node.tagName) ||
        node.attrs.some(
          ({ name, value }) =>
            name === "hidden" ||
            (name === "aria-hidden" && value.toLowerCase() === "true") ||
            (name === "style" && HIDDEN_STYLE.test(value))
        )
      ) {
        return false;
      }
      if (node.childNodes.length > 0) {
        pending.push(node);
      }
      return true;
    });
    removed ||= parent.childNodes.length < count;
  }
  const text = getVisibleHtmlText(fragment.childNodes, "quote")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
  return {
    html: removed ? serialize(fragment) : html,
    media: hasVisibleMediaElement(fragment.childNodes),
    text: text.replaceAll(INVISIBLE_TEXT_REGEX, "") ? text : "",
  };
};

import { parseFragment } from "parse5";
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

export const readComposeQuoteText = (html: string): string => {
  const fragment = parseFragment(html, { scriptingEnabled: false });
  const text = getVisibleHtmlText(fragment.childNodes, "quote")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
  return text.replaceAll(INVISIBLE_TEXT_REGEX, "") ? text : "";
};

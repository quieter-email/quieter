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

export const textToComposeBodyHtml = (value: string): string => {
  const normalized = value.trim();
  if (normalized === "") {
    return "";
  }
  return normalized
    .split(/\r?\n(?:[ \t]*\r?\n)+/gu)
    .map(
      (paragraph) =>
        `<p>${paragraph
          .split(/\r?\n/gu)
          .map(escapeComposeHtml)
          .join("<br>")}</p>`
    )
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

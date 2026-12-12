import { registerMailHtmlCacheReset } from "@quieter/app/lib/mail-html-cache-reset";
import { parseImageSourceSet } from "@quieter/mail/source-set";
import DOMPurify from "dompurify";
import type { Config } from "dompurify";

import {
  clearMailCssCache,
  normalizeMailMedia,
  sanitizeMailCss,
} from "./mail-css";

const TRACKING_PIXEL_SIZE = new Set(["0", "1"]);
const TEXT_URL_REGEX = /\bhttps?:\/\/[^\s<>"']+/giu;
const TEXT_LINK_REGEX =
  /\bhttps?:\/\/[^\s<>"']+|[\w.%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}/giu;
const QUOTE_MARKER_REGEX = /^[ \t]*(?:>[ \t]?)+/gmu;

export type ProcessedMailHtml = {
  calendarLinks: CalendarLink[];
  hasBlockedImages: boolean;
  processedHtml: string;
  referencedContentIds: string[];
};

export type CalendarLink = {
  href: string;
  label: string;
};

export type MailRenderTheme = "dark" | "light";

export type LinkifiedTextSegment =
  | {
      kind: "text";
      value: string;
    }
  | {
      kind: "link";
      href: string;
      value: string;
    };

const EMAIL_SANITIZE_CONFIG: Config = {
  ADD_ATTR: [
    "align",
    "bgcolor",
    "border",
    "background",
    "cellpadding",
    "cellspacing",
    "colspan",
    "height",
    "rowspan",
    "target",
    "valign",
    "width",
  ],
  ADD_TAGS: ["details", "summary", "style"],
  FORBID_TAGS: [
    "audio",
    "base",
    "button",
    "dialog",
    "embed",
    "form",
    "iframe",
    "input",
    "link",
    "meta",
    "object",
    "select",
    "textarea",
    "video",
  ],
  USE_PROFILES: { html: true },
  WHOLE_DOCUMENT: true,
};

const getPlainText = (root: Element): string | undefined => {
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (
      ![
        "HTML",
        "HEAD",
        "BODY",
        "DIV",
        "P",
        "SPAN",
        "BR",
        "A",
        "BLOCKQUOTE",
      ].includes(element.tagName) ||
      [...element.attributes].some(
        (attribute) =>
          !(
            ["class", "id", "lang"].includes(attribute.name) ||
            attribute.name.startsWith("data-") ||
            (attribute.name === "dir" &&
              attribute.value.toLowerCase() === "ltr") ||
            (element.tagName === "A" &&
              ["href", "target", "rel"].includes(attribute.name)) ||
            (element.tagName === "BLOCKQUOTE" &&
              ["style", "type"].includes(attribute.name))
          )
      )
    ) {
      return undefined;
    }
    if (
      element.classList.contains("gmail_quote") &&
      element.tagName !== "BLOCKQUOTE" &&
      element.querySelector("blockquote") === null
    ) {
      return undefined;
    }
    if (element.tagName === "A") {
      const href = element.getAttribute("href") ?? "";
      const label = element.textContent?.trim() ?? "";
      if (
        !(/^https?:\/\//iu.test(href) && href === label) &&
        href !== `mailto:${label}`
      ) {
        return undefined;
      }
    }
  }
  const body = (root.querySelector("body") ?? root).cloneNode(true);
  if (!(body instanceof Element)) {
    return undefined;
  }
  for (const element of body.querySelectorAll("br, p, div, blockquote")) {
    if (element.tagName === "BR") {
      element.replaceWith("\n");
    } else {
      element.prepend("\n");
      element.append("\n");
    }
  }
  return body.textContent
    ?.replaceAll(QUOTE_MARKER_REGEX, "")
    .replaceAll(/\s+/gu, " ")
    .trim();
};

export const splitQuotedText = (
  text: string,
  { preserveQuoteOnly = true } = {}
): { body: string; quoted?: string } => {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  let quoteStart = lines.length;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? "";
    if (/^\s*>/u.test(line)) {
      quoteStart = index;
    } else if (line.trim() !== "") {
      break;
    }
  }
  if (quoteStart === lines.length) {
    return { body: text };
  }

  let attributionEnd = quoteStart;
  while (attributionEnd > 0 && lines[attributionEnd - 1]?.trim() === "") {
    attributionEnd -= 1;
  }
  let attributionStart = attributionEnd;
  while (
    attributionStart > 0 &&
    (lines[attributionStart - 1]?.trim() ?? "") !== ""
  ) {
    attributionStart -= 1;
  }
  const attribution = lines
    .slice(attributionStart, attributionEnd)
    .join(" ")
    .trim();
  const splitAt =
    attributionEnd - attributionStart <= 3 &&
    attribution.endsWith(":") &&
    (/<[^\s<>]+@[^\s<>]+>/u.test(attribution) ||
      /\bwrote:$/iu.test(attribution))
      ? attributionStart
      : quoteStart;
  const body = lines.slice(0, splitAt).join("\n").trimEnd();
  if (body === "" && preserveQuoteOnly) {
    return { body: text };
  }

  return {
    body,
    quoted: [
      ...lines.slice(splitAt, quoteStart),
      ...lines
        .slice(quoteStart)
        .map((line) => line.replace(/^\s*>[ \t]?/u, "")),
    ]
      .join("\n")
      .trim(),
  };
};

export const linkifyText = (text: string): LinkifiedTextSegment[] => {
  const segments: LinkifiedTextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(TEXT_LINK_REGEX)) {
    const [matchedText] = match;
    const index = match.index ?? 0;
    const isUrl = /^https?:/iu.test(matchedText);
    const value = isUrl ? matchedText.replace(/[.,;:!?]+$/u, "") : matchedText;
    const trailing = matchedText.slice(value.length);

    if (index > cursor) {
      segments.push({ kind: "text", value: text.slice(cursor, index) });
    }

    segments.push({
      href: isUrl ? value : `mailto:${value}`,
      kind: "link",
      value,
    });
    if (trailing) {
      segments.push({ kind: "text", value: trailing });
    }

    cursor = index + matchedText.length;
  }

  if (cursor < text.length) {
    segments.push({ kind: "text", value: text.slice(cursor) });
  }

  return segments.length ? segments : [{ kind: "text", value: text }];
};

const OUTLOOK_CALENDAR_HOSTS = new Set([
  "outlook.live.com",
  "outlook.office.com",
  "outlook.office365.com",
]);
const MAX_CALENDAR_LINKS = 3;

const isGoogleCalendarUrl = (url: URL): boolean => {
  const hostname = url.hostname.toLowerCase();
  if (hostname !== "calendar.google.com" && hostname !== "www.google.com") {
    return false;
  }

  const pathname = url.pathname.toLowerCase().replace(/\/+$/u, "");
  const googleAction = url.searchParams.get("action")?.toLowerCase();
  if (pathname === "/calendar/event") {
    return url.searchParams.has("eid") || googleAction === "view";
  }
  if (pathname === "/calendar/render") {
    return googleAction === "template";
  }
  return false;
};

const isOutlookCalendarUrl = (url: URL): boolean => {
  const hostname = url.hostname.toLowerCase();
  if (!OUTLOOK_CALENDAR_HOSTS.has(hostname)) {
    return false;
  }

  const pathname = url.pathname.toLowerCase();
  const outlookPath = url.searchParams.get("path")?.toLowerCase();
  if (pathname.includes("/calendar/0/deeplink/compose")) {
    return true;
  }
  if (pathname.includes("/calendar/item/")) {
    return true;
  }
  if ((outlookPath ?? "").startsWith("/calendar/action/compose")) {
    return true;
  }
  return url.searchParams.get("rru")?.toLowerCase() === "addevent";
};

export const getCalendarLink = (href: string): CalendarLink | null => {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  if (isGoogleCalendarUrl(url)) {
    return { href: url.href, label: "Open in Google Calendar" };
  }

  if (isOutlookCalendarUrl(url)) {
    return { href: url.href, label: "Open in Outlook Calendar" };
  }

  const pathname = url.pathname.toLowerCase().replace(/\/+$/u, "");
  if (pathname.endsWith(".ics")) {
    return { href: url.href, label: "Open calendar invite" };
  }

  return null;
};

export const getCalendarLinks = (hrefs: Iterable<string>): CalendarLink[] => {
  const links: CalendarLink[] = [];
  const seen = new Set<string>();

  for (const href of hrefs) {
    const calendarLink = getCalendarLink(href);
    if (!calendarLink || seen.has(calendarLink.href)) {
      continue;
    }

    seen.add(calendarLink.href);
    links.push(calendarLink);
    if (links.length === MAX_CALENDAR_LINKS) {
      break;
    }
  }

  return links;
};

const linkifyBareUrls = (document: Document) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) {
      continue;
    }
    const textNode = node;
    TEXT_URL_REGEX.lastIndex = 0;
    if (!TEXT_URL_REGEX.test(textNode.data)) {
      continue;
    }
    if (textNode.parentElement?.closest("a, style, script, textarea, title")) {
      continue;
    }
    nodes.push(textNode);
  }

  for (const node of nodes) {
    const fragment = document.createDocumentFragment();

    for (const segment of linkifyText(node.data)) {
      if (segment.kind === "text") {
        fragment.append(segment.value);
        continue;
      }

      let url: URL;
      try {
        url = new URL(segment.href);
      } catch {
        fragment.append(segment.value);
        continue;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        fragment.append(segment.value);
        continue;
      }

      const link = document.createElement("a");
      link.href = url.href;
      link.textContent = segment.value;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      fragment.append(link);
    }

    node.replaceWith(fragment);
  }
};

const isHiddenPreheaderStyle = (style: string): boolean =>
  style.includes("display:none") ||
  style.includes("display: none") ||
  style.includes("font-size:0") ||
  style.includes("font-size: 0") ||
  style.includes("line-height:0") ||
  style.includes("line-height: 0") ||
  style.includes("max-height:0") ||
  style.includes("max-height: 0") ||
  style.includes("mso-hide:all") ||
  style.includes("opacity:0") ||
  style.includes("opacity: 0");

const removePreheaderContent = (
  document: Document,
  prepareImage?: MailImagePolicy["resolveImage"]
) => {
  for (const element of document.querySelectorAll(
    ".preheader, .preheaderText, [class*='preheader']"
  )) {
    const style = element.getAttribute("style") ?? "";
    if (
      isHiddenPreheaderStyle(
        prepareImage === undefined
          ? style
          : sanitizeMailCss(style, {
              cacheMode: "preserve:allow",
              context: "declarationList",
              resolveImage: prepareImage,
            })
      )
    ) {
      element.remove();
    }
  }
};

const collapseQuoted = (document: Document) => {
  for (const element of document.querySelectorAll(".gmail_quote")) {
    if (element.closest("details.quoted-toggle")) {
      continue;
    }

    const details = document.createElement("details");
    details.className = "quoted-toggle";
    const summary = document.createElement("summary");
    summary.textContent = "Show quoted text";
    element.replaceWith(details);
    details.append(summary, element);
  }
};

const removeTrackingPixels = (document: Document) => {
  for (const image of document.querySelectorAll("img")) {
    const width = image.getAttribute("width");
    const height = image.getAttribute("height");
    if (
      (width ?? "") !== "" &&
      (height ?? "") !== "" &&
      TRACKING_PIXEL_SIZE.has(width ?? "") &&
      TRACKING_PIXEL_SIZE.has(height ?? "")
    ) {
      image.remove();
    }
  }
};

const BLOCKED_RESOURCE_ATTRIBUTES = new Set([
  "action",
  "archive",
  "attributionsrc",
  "autofocus",
  "cite",
  "classid",
  "codebase",
  "command",
  "commandfor",
  "data",
  "datasrc",
  "data-quieter-cid",
  "download",
  "dynsrc",
  "exportparts",
  "formaction",
  "icon",
  "is",
  "longdesc",
  "lowsrc",
  "manifest",
  "part",
  "ping",
  "popover",
  "popovertarget",
  "popovertargetaction",
  "poster",
  "profile",
  "slot",
  "srcdoc",
  "usemap",
  "xlink:href",
  "xml:base",
]);
const IMAGE_DATA_URL_REGEX =
  /^data:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon);base64,[a-z\d+/]*={0,2}$/iu;
const MAIL_RENDER_STYLES = `
  html {
    background: #ffffff;
    color: #000000;
    color-scheme: light;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 14px;
    line-height: normal;
  }
  body { margin: 0; }
  a:focus-visible, summary:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }
  details.quoted-toggle {
    border-left: 2px solid #d1d5db;
    margin-top: 0.75em;
    padding-left: 8px;
  }
  details.quoted-toggle > summary {
    color: #6b7280;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }
  details.quoted-toggle > summary::-webkit-details-marker { display: none; }
`;

export const normalizeMailContentId = (value: string): string | undefined => {
  let normalized = value.trim();
  if (/^cid:/iu.test(normalized)) {
    try {
      normalized = decodeURIComponent(normalized.slice(4));
    } catch {
      return undefined;
    }
  }
  normalized = normalized.trim().replaceAll(/^<|>$/gu, "").toLowerCase();
  // oxlint-disable-next-line eslint/no-control-regex -- Reject URL controls and invalid CID delimiters.
  return normalized.length > 0 && !/[\u0000-\u0020<>]/u.test(normalized)
    ? normalized
    : undefined;
};

type MailImagePolicy = {
  cacheMode?: string;
  hasBlockedImages: boolean;
  referencedContentIds: Set<string>;
  resolveImage: (
    value: string,
    onContentId?: (id: string) => void
  ) => string | null;
};

const createImagePolicy = ({
  inlineImageUrls,
  preserveContentIds,
  shouldLoadImages,
}: {
  inlineImageUrls?: ReadonlyMap<string, string>;
  preserveContentIds: boolean;
  shouldLoadImages: boolean;
}): MailImagePolicy => {
  let cacheMode: string | undefined;
  if (inlineImageUrls === undefined) {
    const loadMode = shouldLoadImages ? "allow" : "block";
    cacheMode = preserveContentIds ? `preserve:${loadMode}` : loadMode;
  }
  const policy: MailImagePolicy = {
    cacheMode,
    hasBlockedImages: false,
    referencedContentIds: new Set(),
    resolveImage: (value, onContentId): string | null => {
      const source = value.trim();
      // oxlint-disable-next-line eslint/no-control-regex -- Reject URL controls before protocol classification.
      if (source === "" || /[\u0000-\u001F\u007F]/u.test(source)) {
        return null;
      }
      if (/^cid:/iu.test(source)) {
        const contentId = normalizeMailContentId(source);
        if (contentId === undefined) {
          return null;
        }
        policy.referencedContentIds.add(contentId);
        onContentId?.(contentId);
        if (preserveContentIds) {
          return `cid:${encodeURIComponent(contentId)}`;
        }
        const ownedUrl = inlineImageUrls?.get(contentId);
        return ownedUrl !== undefined && ownedUrl.startsWith("blob:")
          ? ownedUrl
          : null;
      }
      if (source.startsWith("#") || IMAGE_DATA_URL_REGEX.test(source)) {
        return source;
      }

      let url: URL;
      try {
        url = new URL(source.startsWith("//") ? `https:${source}` : source);
      } catch {
        return null;
      }
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username !== "" ||
        url.password !== ""
      ) {
        return null;
      }
      if (!shouldLoadImages) {
        policy.hasBlockedImages = true;
        return null;
      }
      return url.href;
    },
  };
  return policy;
};

export const resolveComposeImageSource = (
  source: string,
  shouldLoadImages: boolean
): string | null => {
  if (source.startsWith("blob:")) {
    return source;
  }
  return createImagePolicy({
    preserveContentIds: true,
    shouldLoadImages,
  }).resolveImage(source);
};

const sanitizeImageSet = (
  source: string,
  resolveImage: MailImagePolicy["resolveImage"]
): string =>
  parseImageSourceSet(source)
    .flatMap((candidate) => {
      const resolved = resolveImage(candidate.source);
      return resolved === null
        ? []
        : [
            `${resolved}${candidate.descriptor ? ` ${candidate.descriptor}` : ""}`,
          ];
    })
    .join(", ");

const applyDocumentPolicy = (
  document: Document,
  policy: MailImagePolicy,
  prepareImage?: MailImagePolicy["resolveImage"]
) => {
  let requiresInlineImageRender = false;
  const resolveResource = (value: string) =>
    policy.resolveImage(value, () => {
      requiresInlineImageRender = true;
    });
  let cssCacheMode: string | undefined;
  if (policy.cacheMode !== undefined) {
    cssCacheMode =
      prepareImage === undefined
        ? policy.cacheMode
        : `render:${policy.cacheMode}`;
  }
  const cssOptions = {
    cacheMode: cssCacheMode,
    prepareImage,
    resolveImage: resolveResource,
  };
  // oxlint-disable-next-line unicorn/no-useless-spread -- Removing children mutates the live collection.
  for (const child of [...document.head.children]) {
    if (child.tagName !== "STYLE") {
      child.remove();
    }
  }

  for (const element of document.querySelectorAll("*")) {
    if (
      element.tagName === "SOURCE" &&
      element.parentElement?.tagName !== "PICTURE"
    ) {
      element.remove();
      continue;
    }
    if (element instanceof HTMLElement) {
      delete element.dataset.quieterCid;
    }
    // oxlint-disable-next-line unicorn/no-useless-spread -- Attribute removal mutates the live collection.
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (BLOCKED_RESOURCE_ATTRIBUTES.has(name) || name.startsWith("on")) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (
        name === "media" &&
        (element.tagName === "STYLE" || element.tagName === "SOURCE")
      ) {
        element.setAttribute(name, normalizeMailMedia(attribute.value));
        continue;
      }
      if (name === "style") {
        const css = sanitizeMailCss(attribute.value, {
          ...cssOptions,
          context: "declarationList",
        });
        if (css === "") {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, css);
        }
        continue;
      }
      if (name === "background" || name === "src") {
        let resolved: string | null = null;
        if (name === "background") {
          resolved = resolveResource(attribute.value);
        } else if (element instanceof HTMLImageElement) {
          resolved = policy.resolveImage(
            attribute.value,
            prepareImage === undefined
              ? undefined
              : (contentId) => {
                  element.dataset.quieterCid = contentId;
                }
          );
        }
        if (resolved === null) {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, resolved);
        }
        continue;
      }
      if (name === "srcset") {
        const resolved =
          element.tagName === "IMG" || element.tagName === "SOURCE"
            ? sanitizeImageSet(attribute.value, resolveResource)
            : "";
        if (resolved === "") {
          element.removeAttribute(name);
        } else {
          element.setAttribute(name, resolved);
        }
        continue;
      }
      if (name !== "href") {
        continue;
      }
      if (element.tagName !== "A" && element.tagName !== "AREA") {
        element.removeAttribute(name);
        continue;
      }
      const href = attribute.value.trim();
      if (href.startsWith("#")) {
        element.setAttribute(name, href);
        element.removeAttribute("target");
        continue;
      }
      let url: URL;
      try {
        url = new URL(href.startsWith("//") ? `https:${href}` : href);
      } catch {
        element.removeAttribute(name);
        continue;
      }
      if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) {
        element.removeAttribute(name);
        continue;
      }
      element.setAttribute(name, url.href);
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
    }

    if (element.tagName === "STYLE") {
      element.textContent = sanitizeMailCss(element.textContent ?? "", {
        ...cssOptions,
        context: "stylesheet",
      });
    }
    if (element.tagName === "IMG") {
      element.setAttribute("referrerpolicy", "no-referrer");
    }
  }
  return requiresInlineImageRender;
};

const MAX_CACHED_HTML_LENGTH = 256_000;

const rememberMailHtml = <T>(cache: Map<string, T>, key: string, value: T) => {
  if (key.length > MAX_CACHED_HTML_LENGTH) {
    return value;
  }
  if (cache.size === 64) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
  return value;
};

const readMailHtml = <T>(cache: Map<string, T>, key: string) => {
  const cached = cache.get(key);
  if (cached !== undefined) {
    cache.delete(key);
    cache.set(key, cached);
  }
  return cached;
};

const finishMailDocument = (
  document: Document,
  policy: MailImagePolicy
): Omit<ProcessedMailHtml, "processedHtml"> => {
  const calendarLinks = getCalendarLinks(
    Array.from(document.querySelectorAll("a"), (link) =>
      link.closest("details.quoted-toggle")
        ? ""
        : (link.getAttribute("href") ?? "")
    )
  );
  const defaults = document.createElement("style");
  defaults.textContent = MAIL_RENDER_STYLES;
  document.head.prepend(defaults);

  return {
    calendarLinks,
    hasBlockedImages: policy.hasBlockedImages,
    referencedContentIds: [...policy.referencedContentIds],
  };
};

type RenderedMailHtml = Omit<ProcessedMailHtml, "processedHtml"> & {
  cloneDocument: () => HTMLElement;
  requiresInlineImageRender: boolean;
};
type CachedMailDocument = {
  plainText: string | undefined;
  rendered?: RenderedMailHtml;
};
const mailDocumentCache = new Map<string, CachedMailDocument>();
let cacheResetRegistered = false;

export const clearMailHtmlCaches = () => {
  mailDocumentCache.clear();
  clearMailCssCache();
};

const buildRenderedMailHtml = (
  document: Document,
  shouldLoadImages: boolean,
  inlineImageUrls?: ReadonlyMap<string, string>
): RenderedMailHtml => {
  const policy = createImagePolicy({
    inlineImageUrls,
    preserveContentIds: false,
    shouldLoadImages,
  });
  const { resolveImage: prepareImage } = createImagePolicy({
    preserveContentIds: true,
    shouldLoadImages: true,
  });
  collapseQuoted(document);
  removeTrackingPixels(document);
  removePreheaderContent(document, prepareImage);
  const requiresInlineImageRender = applyDocumentPolicy(
    document,
    policy,
    inlineImageUrls === undefined ? prepareImage : undefined
  );
  linkifyBareUrls(document);
  return {
    ...finishMailDocument(document, policy),
    cloneDocument: () =>
      window.document.importNode(document.documentElement, true),
    requiresInlineImageRender,
  };
};

export const renderEmailHtml = ({
  html,
  inlineImageUrls,
  text,
  shouldLoadImages,
  theme: _theme,
}: {
  html: string;
  inlineImageUrls?: ReadonlyMap<string, string>;
  text?: string;
  shouldLoadImages: boolean;
  theme: MailRenderTheme;
}): { kind: "text" } | { kind: "html"; mail: RenderedMailHtml } => {
  if (!cacheResetRegistered) {
    cacheResetRegistered = true;
    registerMailHtmlCacheReset(clearMailHtmlCaches);
  }
  if (inlineImageUrls !== undefined) {
    const root = DOMPurify.sanitize(html, {
      ...EMAIL_SANITIZE_CONFIG,
      RETURN_DOM: true,
    });
    if (typeof Element === "undefined" || !(root instanceof Element)) {
      return { kind: "text" };
    }
    return {
      kind: "html",
      mail: buildRenderedMailHtml(
        root.ownerDocument,
        shouldLoadImages,
        inlineImageUrls
      ),
    };
  }

  const key = `${shouldLoadImages ? "1" : "0"}\0${html}`;
  const normalizedText = text
    ?.replaceAll(QUOTE_MARKER_REGEX, "")
    .replaceAll(/\s+/gu, " ")
    .trim();
  let cached = readMailHtml(mailDocumentCache, key);
  let document: Document | undefined;
  if (cached === undefined) {
    const root = DOMPurify.sanitize(html, {
      ...EMAIL_SANITIZE_CONFIG,
      RETURN_DOM: true,
    });
    if (typeof Element === "undefined" || !(root instanceof Element)) {
      return { kind: "text" };
    }
    document = root.ownerDocument;
    cached = rememberMailHtml(mailDocumentCache, key, {
      plainText: getPlainText(root),
    });
  }
  if (
    normalizedText &&
    (cached.plainText === normalizedText || cached.plainText === "")
  ) {
    return { kind: "text" };
  }
  if (cached.rendered === undefined) {
    if (document === undefined) {
      const root = DOMPurify.sanitize(html, {
        ...EMAIL_SANITIZE_CONFIG,
        RETURN_DOM: true,
      });
      if (typeof Element === "undefined" || !(root instanceof Element)) {
        return { kind: "text" };
      }
      document = root.ownerDocument;
    }
    cached.rendered = buildRenderedMailHtml(document, shouldLoadImages);
  }
  return { kind: "html", mail: cached.rendered };
};

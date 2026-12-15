"use client";

import {
  ArrowUpRight01Icon,
  Calendar03Icon,
  Image01Icon,
} from "@hugeicons/core-free-icons";
import { ORPCError } from "@orpc/client";
import {
  getCalendarLinks,
  linkifyText,
  normalizeMailContentId,
  renderEmailHtml,
  splitQuotedText,
} from "@quieter/app/features/message-thread/domain/mail-html";
import type {
  CalendarLink,
  LinkifiedTextSegment,
} from "@quieter/app/features/message-thread/domain/mail-html";
import { useExternalImagesPreference } from "@quieter/app/features/settings/domain/external-images-setting";
import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { loadInlineMessageAttachments } from "@quieter/app/lib/mail/attachments";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Button, buttonVariants } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { surfaceVariants } from "@quieter/ui/surface";
import * as Sentry from "@sentry/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { MailSearchHighlight } from "../../message-list/components/mail-search-highlight";

export type MessageBodyLoadState =
  | { kind: "ready" }
  | { kind: "loading" }
  | { kind: "paused" }
  | { kind: "error"; error: unknown };

type MessageBodyProps = {
  focused?: boolean;
  bodyLoadState?: MessageBodyLoadState;
  loadExternalImages?: boolean;
  mailboxId: string;
  message: Pick<
    MessageListItem,
    "id" | "bodyHtml" | "bodyText" | "inlineImages"
  >;
  onRetry?: () => void;
};

const REMOTE_IMAGE_REGEX = /^https?:\/\//iu;

const focusMailElement = (element: HTMLElement) => {
  if (element.tabIndex < 0 && !element.hasAttribute("tabindex")) {
    element.setAttribute("tabindex", "-1");
    element.addEventListener(
      "blur",
      () => {
        element.removeAttribute("tabindex");
      },
      {
        once: true,
      }
    );
  }
  element.focus({ preventScroll: true });
};

const CalendarLinkActions = ({ links }: { links: CalendarLink[] }) => {
  if (links.length === 0) {
    return null;
  }

  return (
    <section aria-label="Calendar actions" className={surfaceVariants()}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-control text-muted-fg"
          >
            <Icon icon={Calendar03Icon} />
          </div>
          <p className="min-w-0 text-body/snug text-muted-fg">
            {links.length === 1
              ? "This message includes a calendar event."
              : "This message includes calendar events."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {links.map((link) => (
            <a
              aria-label={link.label}
              className={cn(
                buttonVariants({ size: "sm", variant: "subtle-link" })
              )}
              href={link.href}
              key={link.href}
              rel="noopener noreferrer"
              target="_blank"
            >
              {link.label}
              <Icon aria-hidden size={14} icon={ArrowUpRight01Icon} />
            </a>
          ))}
        </div>
      </div>
    </section>
  );
};

const EMPTY_FILES: (File | undefined)[] = [];
const customPropertyCache = new Map<string, string[]>();

const getCssScopeKey = (host: HTMLElement): string => {
  const root = document.documentElement;
  const parts = [
    root.className,
    root.dataset.theme ?? "",
    root.dataset.colorTheme ?? "",
    root.getAttribute("style") ?? "",
  ];
  for (
    let ancestor = host.parentElement;
    ancestor !== null && ancestor !== root;
    ancestor = ancestor.parentElement
  ) {
    const className =
      typeof ancestor.className === "string" ? ancestor.className : "";
    const style = ancestor.getAttribute("style") ?? "";
    const theme =
      ancestor instanceof HTMLElement
        ? `${ancestor.dataset.theme ?? ""}:${ancestor.dataset.colorTheme ?? ""}`
        : "";
    if (className !== "" || style !== "" || theme !== ":") {
      parts.push(ancestor.tagName, className, style, theme);
    }
  }
  return parts.join("\0");
};

const getInheritedCustomProperties = (host: HTMLElement): string[] => {
  const scopeKey = getCssScopeKey(host);
  const cached = customPropertyCache.get(scopeKey);
  if (cached !== undefined) {
    return cached;
  }
  // Read from host's parent so existing inline `initial` resets on `host` cannot poison the cache.
  const source = host.parentElement ?? document.documentElement;
  const names = [...getComputedStyle(source)].filter((property) =>
    property.startsWith("--")
  );
  if (customPropertyCache.size >= 16) {
    const oldest = customPropertyCache.keys().next().value;
    if (oldest !== undefined) {
      customPropertyCache.delete(oldest);
    }
  }
  customPropertyCache.set(scopeKey, names);
  return names;
};

const HtmlMessageBodyContent = ({
  html,
  inlineImages,
  mailboxId,
  messageId,
  onShowImages,
  processedMail,
  shouldLoadImages,
}: {
  html: string;
  inlineImages: MessageListItem["inlineImages"];
  mailboxId: string;
  messageId: string;
  onShowImages: () => void;
  processedMail: Extract<
    ReturnType<typeof renderEmailHtml>,
    { kind: "html" }
  >["mail"];
  shouldLoadImages: boolean;
}) => {
  const [cspViolationHtml, setCspViolationHtml] = useState<string | null>(null);
  const cspViolation = cspViolationHtml === html;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const hostPropertiesRef = useRef<string[]>([]);
  const shadowRootRef = useRef<ShadowRoot | null>(null);
  const mountedHtmlRef = useRef<string | null>(null);
  const inlineUrlsRef = useRef(new Map<string, { file: File; url: string }>());
  const reportedInlineImageErrorsRef = useRef(new WeakSet<Error>());
  const inlineAttachments = useMemo(() => {
    const referencedContentIds = new Set(processedMail.referencedContentIds);
    const attachments = new Map<
      string,
      NonNullable<MessageListItem["inlineImages"]>[number] | null
    >();

    for (const attachment of inlineImages ?? []) {
      const contentId = normalizeMailContentId(attachment.contentId);
      if (!contentId || !referencedContentIds.has(contentId)) {
        continue;
      }
      attachments.set(
        contentId,
        attachments.has(contentId) ? null : attachment
      );
    }

    return [...attachments].flatMap(([contentId, attachment]) =>
      attachment ? [{ attachment, contentId }] : []
    );
  }, [inlineImages, processedMail.referencedContentIds]);
  const queryClient = useQueryClient();
  const { data: inlineImageFiles, error: inlineImageError } = useQuery({
    enabled: inlineAttachments.length > 0 && !isSandboxMailboxId(mailboxId),
    queryFn: async ({ signal }) =>
      await loadInlineMessageAttachments({
        attachments: inlineAttachments.map(({ attachment }) => attachment),
        mailboxId,
        messageId,
        queryClient,
        signal,
      }),
    queryKey: [
      "message-inline-attachments",
      mailboxId,
      messageId,
      inlineAttachments
        .map(({ attachment }) => attachment.attachmentId)
        .toSorted(),
    ],
    staleTime: Infinity,
  });
  const remoteImagesPresent =
    !shouldLoadImages && processedMail.hasBlockedImages;

  useEffect(() => {
    const error = inlineImageError;
    if (
      error &&
      !isExpectedClientError(error) &&
      !(error instanceof ORPCError && error.status < 500) &&
      error.name !== "AbortError" &&
      !reportedInlineImageErrorsRef.current.has(error)
    ) {
      reportedInlineImageErrorsRef.current.add(error);
      Sentry.captureException(
        new Error("An inline message image could not be loaded."),
        { tags: { boundary: "message-inline-image" } }
      );
    }
  }, [inlineImageError]);

  const fallbackFiles = useMemo(
    () =>
      processedMail.requiresInlineImageRender
        ? inlineAttachments.map(({ attachment }) =>
            inlineImageFiles?.get(attachment.attachmentId)
          )
        : EMPTY_FILES,
    [
      inlineAttachments,
      inlineImageFiles,
      processedMail.requiresInlineImageRender,
    ]
  );
  const fallbackAttachments = processedMail.requiresInlineImageRender
    ? inlineAttachments
    : undefined;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    // `all` leaves custom properties inherited from the app and ancestor layout containers intact.
    const propertyNames = getInheritedCustomProperties(host);
    if (hostPropertiesRef.current !== propertyNames) {
      for (const property of hostPropertiesRef.current) {
        host.style.removeProperty(property);
      }
      for (const property of propertyNames) {
        host.style.setProperty(property, "initial");
      }
      hostPropertiesRef.current = propertyNames;
    }

    let shadowRoot = shadowRootRef.current;
    if (!shadowRoot) {
      shadowRoot = host.attachShadow({ mode: "open" });
      shadowRootRef.current = shadowRoot;
    }

    const previousElements =
      mountedHtmlRef.current === html
        ? [...shadowRoot.querySelectorAll("*")]
        : [];
    mountedHtmlRef.current = html;
    const detailsStates = previousElements.flatMap((element, index) =>
      element instanceof HTMLDetailsElement
        ? [{ index, open: element.open }]
        : []
    );
    const focusedElementIndex = shadowRoot.activeElement
      ? previousElements.indexOf(shadowRoot.activeElement)
      : -1;
    const inlineImageUrls = new Map<string, string>();
    for (const [index, { contentId }] of fallbackAttachments?.entries() ?? []) {
      const file = fallbackFiles[index];
      if (file) {
        inlineImageUrls.set(contentId, URL.createObjectURL(file));
      }
    }

    let nextDocument: HTMLElement;
    if (inlineImageUrls.size > 0) {
      const resolved = renderEmailHtml({
        html,
        inlineImageUrls,
        shouldLoadImages,
        theme: "light",
      });
      nextDocument =
        resolved.kind === "html"
          ? resolved.mail.cloneDocument()
          : processedMail.cloneDocument();
    } else {
      nextDocument = processedMail.cloneDocument();
    }
    const nextElements =
      detailsStates.length > 0 || focusedElementIndex >= 0
        ? [nextDocument, ...nextDocument.querySelectorAll("*")]
        : [];
    for (const { index, open } of detailsStates) {
      const element = nextElements[index];
      if (element instanceof HTMLDetailsElement) {
        element.open = open;
      }
    }
    shadowRoot.replaceChildren(nextDocument);

    const nextFocusedElement = nextElements[focusedElementIndex];
    if (nextFocusedElement instanceof HTMLElement) {
      focusMailElement(nextFocusedElement);
    }

    return () => {
      for (const objectUrl of inlineImageUrls.values()) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [
    fallbackAttachments,
    fallbackFiles,
    html,
    processedMail,
    shouldLoadImages,
  ]);

  useEffect(() => {
    const root = shadowRootRef.current;
    const existingUrls = inlineUrlsRef.current;
    if (!root || processedMail.requiresInlineImageRender) {
      for (const { url } of existingUrls.values()) {
        URL.revokeObjectURL(url);
      }
      existingUrls.clear();
      return;
    }

    const activeFiles = new Map<string, File>();
    for (const { attachment, contentId } of inlineAttachments) {
      const file = inlineImageFiles?.get(attachment.attachmentId);
      if (file) {
        activeFiles.set(contentId, file);
      }
    }

    for (const [contentId, entry] of existingUrls) {
      if (activeFiles.get(contentId) !== entry.file) {
        URL.revokeObjectURL(entry.url);
        existingUrls.delete(contentId);
      }
    }

    for (const [contentId, file] of activeFiles) {
      if (!existingUrls.has(contentId)) {
        existingUrls.set(contentId, { file, url: URL.createObjectURL(file) });
      }
    }

    for (const image of root.querySelectorAll<HTMLImageElement>(
      "img[data-quieter-cid]"
    )) {
      const url = existingUrls.get(image.dataset.quieterCid ?? "")?.url;
      if (url === undefined) {
        image.removeAttribute("src");
      } else if (image.getAttribute("src") !== url) {
        image.setAttribute("src", url);
      }
    }
  }, [inlineAttachments, inlineImageFiles, processedMail]);

  useEffect(
    () => () => {
      for (const { url } of inlineUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      inlineUrlsRef.current.clear();
    },
    []
  );

  const handleImageError = useEffectEvent((event: Event) => {
    const { target } = event;
    if (!(target instanceof HTMLImageElement)) {
      return;
    }

    if (
      !shouldLoadImages &&
      REMOTE_IMAGE_REGEX.test(target.currentSrc || target.src)
    ) {
      setCspViolationHtml(html);
    }
  });

  useEffect(() => {
    const root = shadowRootRef.current;
    if (!root) {
      return;
    }

    root.addEventListener("error", handleImageError, true);

    const handleClick = (event: Event) => {
      const { target } = event;
      if (!(target instanceof Element)) {
        return;
      }

      const link = target.closest("a");
      if (!link) {
        return;
      }
      if (
        event instanceof MouseEvent &&
        event.type === "auxclick" &&
        event.button !== 1
      ) {
        return;
      }

      event.preventDefault();
      const href = link.getAttribute("href");
      if (!href) {
        return;
      }
      if (href.startsWith("#")) {
        let fragment = href.slice(1);
        try {
          fragment = decodeURIComponent(fragment);
        } catch {
          // Malformed escapes can still be literal element IDs.
        }
        const destination = fragment
          ? (root.querySelector(`#${CSS.escape(fragment)}`) ??
            [...root.querySelectorAll("a[name]")].find(
              (anchor) => anchor.getAttribute("name") === fragment
            ))
          : root.querySelector("body");
        if (destination instanceof HTMLElement) {
          let ancestor: HTMLElement | null = destination;
          while (ancestor) {
            if (ancestor instanceof HTMLDetailsElement) {
              ancestor.open = true;
            }
            ancestor = ancestor.parentElement;
          }
          destination.scrollIntoView({ block: "start" });
          focusMailElement(destination);
        }
      } else if (REMOTE_IMAGE_REGEX.test(href)) {
        window.open(href, "_blank", "noopener,noreferrer");
      } else if (/^mailto:/iu.test(href)) {
        window.location.href = href;
      }
    };

    root.addEventListener("click", handleClick);
    root.addEventListener("auxclick", handleClick);

    return () => {
      root.removeEventListener("error", handleImageError, true);
      root.removeEventListener("click", handleClick);
      root.removeEventListener("auxclick", handleClick);
    };
  }, []);

  return (
    <div className="space-y-4">
      <CalendarLinkActions links={processedMail.calendarLinks} />
      {!shouldLoadImages && (remoteImagesPresent || cspViolation) && (
        <section aria-label="Remote images" className={surfaceVariants()}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-control text-muted-fg"
              >
                <Icon icon={Image01Icon} />
              </div>
              <p className="min-w-0 text-body/snug text-muted-fg">
                Remote images are hidden for security reasons.
              </p>
            </div>
            <Button
              className="w-fit shrink-0 sm:ml-auto"
              onClick={onShowImages}
              size="sm"
              type="button"
              variant="default"
            >
              Show images
            </Button>
          </div>
        </section>
      )}
      <div className="relative isolate w-full max-w-full min-w-0 overflow-x-auto contain-content">
        <div
          ref={hostRef}
          style={{
            // oxlint-disable shadcn/no-inline-styles -- Sender documents must not inherit app presentation.
            all: "initial",
            direction: "ltr",
            display: "block",
            unicodeBidi: "normal",
            // oxlint-enable shadcn/no-inline-styles
          }}
        />
      </div>
    </div>
  );
};

const LinkifiedText = ({ segments }: { segments: LinkifiedTextSegment[] }) =>
  segments.map((segment) =>
    segment.kind === "link" ? (
      <a
        className="rounded-sm text-primary underline decoration-border underline-offset-2 hover:decoration-current focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
        href={segment.href}
        key={`link:${segment.href}`}
        rel="noopener noreferrer"
        target={segment.href.startsWith("mailto:") ? undefined : "_blank"}
      >
        <MailSearchHighlight field="content" text={segment.value} />
      </a>
    ) : (
      <MailSearchHighlight
        field="content"
        key={`text:${segment.value}`}
        text={segment.value}
      />
    )
  );

const PlainTextMessageBody = ({
  focused,
  text,
}: {
  focused?: boolean;
  text: string;
}) => {
  const { body, calendarLinks, quoted } = useMemo(() => {
    const split = splitQuotedText(text);
    const bodySegments = linkifyText(split.body);

    return {
      body: bodySegments,
      calendarLinks: getCalendarLinks(
        bodySegments.flatMap((segment) =>
          segment.kind === "link" ? [segment.href] : []
        )
      ),
      quoted:
        split.quoted === undefined ? undefined : linkifyText(split.quoted),
    };
  }, [text]);

  return (
    <>
      <CalendarLinkActions links={calendarLinks} />
      <div
        className={cn("font-sans wrap-break-word whitespace-pre-wrap text-fg", {
          "max-w-132 text-body leading-6": focused !== true,
          "text-body-lg leading-relaxed": focused,
        })}
      >
        <p>
          <LinkifiedText segments={body} />
        </p>
        {quoted === undefined ? null : (
          <Collapsible className="mt-3">
            <CollapsibleTrigger variant="text">
              Show quoted text
            </CollapsibleTrigger>
            <CollapsiblePanel variant="transcript">
              <p className="text-muted-fg">
                <LinkifiedText segments={quoted} />
              </p>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>
    </>
  );
};

const EmailMessageBody = ({
  focused,
  html,
  text,
  inlineImages,
  loadExternalImages,
  mailboxId,
  messageId,
}: {
  focused?: boolean;
  html: string;
  text?: string;
  inlineImages: MessageListItem["inlineImages"];
  loadExternalImages?: boolean;
  mailboxId: string;
  messageId: string;
}) => {
  const { enabled: externalImagesEnabled } = useExternalImagesPreference();
  const [temporaryImagesEnabled, setTemporaryImagesEnabled] = useState(false);
  const shouldLoadImages =
    (loadExternalImages ?? externalImagesEnabled) || temporaryImagesEnabled;
  const rendered = useMemo(
    () => renderEmailHtml({ html, shouldLoadImages, text, theme: "light" }),
    [html, text, shouldLoadImages]
  );
  if (rendered.kind === "text") {
    return (
      <PlainTextMessageBody focused={focused} text={text || "No content."} />
    );
  }
  return (
    <HtmlMessageBodyContent
      html={html}
      inlineImages={inlineImages}
      mailboxId={mailboxId}
      messageId={messageId}
      onShowImages={() => {
        setTemporaryImagesEnabled(true);
      }}
      processedMail={rendered.mail}
      shouldLoadImages={shouldLoadImages}
    />
  );
};

export const MessageBody = ({
  focused,
  bodyLoadState,
  loadExternalImages,
  mailboxId,
  message,
  onRetry,
}: MessageBodyProps) => {
  const fallbackText = message.bodyText?.trim();
  const htmlBody = message.bodyHtml?.trim();
  if (!htmlBody && !fallbackText) {
    if (bodyLoadState?.kind === "error") {
      return (
        <div
          className="flex flex-wrap items-center justify-between gap-3 py-4 text-body-sm"
          role="alert"
        >
          <p className="text-destructive">
            {bodyLoadState.error instanceof Error
              ? bodyLoadState.error.message
              : "Could not load message content."}
          </p>
          {onRetry === undefined ? null : (
            <Button
              onClick={onRetry}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
            </Button>
          )}
        </div>
      );
    }
    if (bodyLoadState?.kind === "paused") {
      return (
        <p aria-live="polite" className="py-4 text-body-sm text-muted-fg">
          Waiting for a connection to load this message…
        </p>
      );
    }
    if (bodyLoadState?.kind === "loading") {
      return (
        <p aria-live="polite" className="py-4 text-body-sm text-muted-fg">
          Loading message…
        </p>
      );
    }
  }

  if (!htmlBody) {
    return (
      <PlainTextMessageBody
        focused={focused}
        text={fallbackText || "No content."}
      />
    );
  }

  return (
    <EmailMessageBody
      focused={focused}
      html={htmlBody}
      inlineImages={message.inlineImages}
      key={`${mailboxId}:${message.id}`}
      loadExternalImages={loadExternalImages}
      mailboxId={mailboxId}
      messageId={message.id}
      text={fallbackText}
    />
  );
};

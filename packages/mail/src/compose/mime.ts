import { compile } from "html-to-text";
import MailComposer from "nodemailer/lib/mail-composer";
import type { z } from "zod";

import { MAIL_CAPTURE_BODY_LIMIT } from "../capture";
import {
  composeHtmlHasVisibleContent,
  textToComposeBodyHtml,
} from "./body-html";
import type { composeSaveDraftInputSchema } from "./schema";
import {
  hasUnfinishedDraftRecipients,
  QUIETER_DRAFT_HEADER_NAMES,
  splitMailAddressList,
} from "./schema";

type ComposeDraftInput = z.infer<typeof composeSaveDraftInputSchema>;

const readComposeHtmlText = compile({
  limits: {
    maxChildNodes: 10_000,
    maxDepth: 64,
    maxInputLength: MAIL_CAPTURE_BODY_LIMIT,
  },
  selectors: [
    { format: "skip", selector: "head" },
    { format: "skip", selector: "img" },
    { format: "skip", selector: "noframes" },
    { format: "skip", selector: "template" },
    { format: "skip", selector: "title" },
    { options: { hideLinkHrefIfSameAsText: true }, selector: "a" },
    {
      format: "block",
      options: { leadingLineBreaks: 1, trailingLineBreaks: 1 },
      selector: "td",
    },
    {
      format: "block",
      options: { leadingLineBreaks: 1, trailingLineBreaks: 1 },
      selector: "th",
    },
  ],
  wordwrap: false,
});

export const normalizeComposeBodyHtml = (
  draft: Pick<ComposeDraftInput, "bodyHtml" | "inlineImages">
): string =>
  (draft.bodyHtml || "<p></p>").replaceAll(
    /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu,
    (tag) => {
      const imageId =
        /\sdata-compose-inline-id\s*=\s*["'](?<id>[^"']+)["']/iu.exec(tag)
          ?.groups?.id;
      const sourceMatch =
        /\ssrc\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s>]+))/iu.exec(
          tag
        );
      const source =
        sourceMatch?.groups?.double ??
        sourceMatch?.groups?.single ??
        sourceMatch?.groups?.bare;
      const image = draft.inlineImages.find(
        (asset) =>
          asset.id === imageId ||
          source?.toLowerCase() === `cid:${asset.contentId.toLowerCase()}`
      );
      if (image) {
        const cid = `cid:${image.contentId.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}`;
        const withoutId = tag.replaceAll(
          /\s+data-compose-inline-id\s*=\s*["'][^"']*["']/giu,
          ""
        );
        return /\ssrc\s*=/iu.test(withoutId)
          ? withoutId.replace(
              /\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/iu,
              () => ` src="${cid}"`
            )
          : withoutId.replace(/<img\b/iu, () => `<img src="${cid}"`);
      }
      if (source?.startsWith("blob:") === true) {
        throw new Error("An inline image is missing its file content.");
      }
      return tag;
    }
  );

export const resolveComposeMimeBodyHtml = (
  draft: Pick<ComposeDraftInput, "bodyHtml" | "bodyText" | "inlineImages">
): { hasAuthoredHtml: boolean; html: string; text: string } => {
  const normalizedHtml = normalizeComposeBodyHtml(draft);
  const hasAuthoredHtml = composeHtmlHasVisibleContent(normalizedHtml);
  const html =
    !hasAuthoredHtml && draft.bodyText.trim() !== ""
      ? textToComposeBodyHtml(draft.bodyText)
      : normalizedHtml;
  const text =
    draft.bodyText.trim() === "" && hasAuthoredHtml
      ? readComposeHtmlText(html).trim()
      : draft.bodyText;
  return { hasAuthoredHtml, html, text };
};

export const buildMimeMessage = async (
  draft: ComposeDraftInput,
  options?: {
    from?: string | { address: string; name: string };
    htmlTransform?: (html: string) => string;
    includeQuieterDraftHeaders?: boolean;
    messageId?: string;
    omitBccHeader?: boolean;
    replyTo?: string;
    sealedDraftRecipients?: string;
    sentAt?: Date;
  }
): Promise<string> => {
  const recipientHeaderName = QUIETER_DRAFT_HEADER_NAMES.recipients;
  const headers = (draft.headers ?? [])
    .filter(
      ({ name }) => name.toLowerCase() !== recipientHeaderName.toLowerCase()
    )
    .map(({ name, value }) => ({ key: name, value }));
  // Native mail clients must not be able to send an unfinished draft to a subset.
  const omitRecipients =
    options?.includeQuieterDraftHeaders === true &&
    hasUnfinishedDraftRecipients(draft.recipients);
  if (omitRecipients && options.sealedDraftRecipients) {
    headers.push({
      key: recipientHeaderName,
      value: options.sealedDraftRecipients.replaceAll(/.{64}(?=.)/gu, "$& "),
    });
  }
  if (options?.includeQuieterDraftHeaders === true && draft.draftAnchor) {
    for (const field of [
      "seededBy",
      "sourceMessageHeaderId",
      "sourceMessageId",
      "sourceThreadId",
    ] as const) {
      const value = draft.draftAnchor[field];
      if (value !== undefined && value !== null && value !== "") {
        headers.push({ key: QUIETER_DRAFT_HEADER_NAMES[field], value });
      }
    }
  }
  const files = [
    ...draft.inlineImages.map((image) => ({ ...image, disposition: "inline" })),
    ...draft.attachments
      .filter((attachment) => !attachment.isInline)
      .map((attachment) => ({
        ...attachment,
        contentId: undefined,
        disposition: "attachment",
      })),
  ];
  const attachments = await Promise.all(
    files.map(async (attachment) => {
      if (!(attachment.file instanceof Blob)) {
        throw new TypeError("An attachment is missing its file content.");
      }
      return {
        cid: attachment.contentId,
        content: Buffer.from(await attachment.file.arrayBuffer()),
        contentDisposition: attachment.disposition,
        contentType: attachment.mimeType,
        filename: attachment.name,
      };
    })
  );
  const references = [
    ...new Set(
      [
        ...(draft.replyContext?.references ?? []),
        draft.replyContext?.messageHeaderId,
      ].filter(
        (value): value is string => value !== undefined && value.trim() !== ""
      )
    ),
  ];
  const { hasAuthoredHtml, html, text } = resolveComposeMimeBodyHtml(draft);
  const message = new MailComposer({
    attachments,
    bcc: omitRecipients
      ? undefined
      : splitMailAddressList(draft.recipients.bcc),
    cc: omitRecipients ? undefined : splitMailAddressList(draft.recipients.cc),
    date: options?.sentAt,
    disableFileAccess: true,
    disableUrlAccess: true,
    from: options?.from,
    headers,
    html:
      options?.htmlTransform && hasAuthoredHtml
        ? options.htmlTransform(html)
        : html,
    inReplyTo: draft.replyContext?.messageHeaderId,
    messageId: options?.messageId,
    newline: "\r\n",
    references,
    replyTo: options?.replyTo,
    subject: draft.subject,
    text,
    to: omitRecipients ? undefined : splitMailAddressList(draft.recipients.to),
  }).compile();
  message.keepBcc = options?.omitBccHeader !== true;
  const raw = await message.build();
  return raw.toString("utf-8");
};

export const buildPlainTextMessage = async ({
  body,
  messageId,
  subject,
  to,
}: {
  body: string;
  messageId?: string;
  subject: string;
  to: string;
}): Promise<string> => {
  const raw = await new MailComposer({
    disableFileAccess: true,
    disableUrlAccess: true,
    messageId,
    newline: "\r\n",
    subject,
    text: body,
    to,
  })
    .compile()
    .build();
  return raw.toString("utf-8");
};

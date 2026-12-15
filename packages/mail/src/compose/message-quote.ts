import type { MessageListItem } from "../messages";
import { formatMessageDate } from "../thread-list";
import {
  escapeComposeHtml,
  readComposeQuote,
  textToComposeBodyHtml,
} from "./body-html";
import type { ComposeDraftAnchor } from "./schema";

export type ComposeQuoteSource = Pick<
  MessageListItem,
  | "bodyHtml"
  | "bodyText"
  | "snippet"
  | "from"
  | "to"
  | "cc"
  | "subject"
  | "date"
  | "internalDate"
>;

const quotePlainText = (value: string) =>
  value
    .split(/\r?\n/gu)
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

const buildForwardHeaderLines = (
  message: ComposeQuoteSource,
  sentAt: string
) => {
  const lines: string[] = [];

  const from = message.from?.trim() ?? "";
  if (from !== "") {
    lines.push(`From: ${from}`);
  }

  if (sentAt !== "") {
    lines.push(`Date: ${sentAt}`);
  }

  const subject = message.subject?.trim() ?? "";
  if (subject !== "") {
    lines.push(`Subject: ${subject}`);
  }

  const to = message.to?.trim() ?? "";
  if (to !== "") {
    lines.push(`To: ${to}`);
  }

  const cc = message.cc?.trim() ?? "";
  if (cc !== "") {
    lines.push(`Cc: ${cc}`);
  }

  return lines;
};

export const buildComposeMessageQuotes = (
  message: ComposeQuoteSource
): {
  replyHtml: string;
  replyText: string;
  forwardHtml: string;
  forwardText: string;
  formattedDate: string;
} => {
  const formattedDate = formatMessageDate(message, "full");
  const sentAt = formattedDate || message.date?.trim() || "";
  const sender = message.from?.trim() || "Unknown sender";
  const lead = `On ${sentAt || "an earlier message"}, ${sender} wrote:`;
  const headerLines = buildForwardHeaderLines(message, sentAt);
  const headerHtml =
    headerLines.length > 0
      ? `<p data-compose-quote="headers">${headerLines
          .map((line) => {
            const separatorIndex = line.indexOf(":");
            if (separatorIndex === -1) {
              return escapeComposeHtml(line);
            }
            const label = line.slice(0, separatorIndex + 1);
            const value = line.slice(separatorIndex + 1).trim();
            return `<strong>${escapeComposeHtml(label)}</strong> ${escapeComposeHtml(value)}`;
          })
          .join("<br>")}</p>`
      : "";
  const html = message.bodyHtml?.trim();
  const rendered = html ? readComposeQuote(html) : null;
  const text =
    message.bodyText?.trim() ||
    rendered?.text ||
    message.snippet?.trim() ||
    "(No message content)";
  const bodyHtml =
    rendered && (rendered.text || rendered.media)
      ? rendered.html
      : `<p>${escapeComposeHtml(text).replaceAll(/\r?\n/gu, "<br>")}</p>`;
  const body = `<blockquote data-compose-quote="body">${bodyHtml}</blockquote>`;
  return {
    formattedDate,
    forwardHtml: `<p data-compose-quote="forward">---------- Forwarded message ---------</p>${headerHtml}${body}`,
    forwardText: [
      "",
      "",
      "---------- Forwarded message ---------",
      ...headerLines,
      "",
      text,
    ].join("\n"),
    replyHtml: `<p data-compose-quote="lead">${escapeComposeHtml(lead)}</p>${body}`,
    replyText: ["", "", lead, quotePlainText(text)].join("\n"),
  };
};

const withSubjectPrefix = (
  subject: string | undefined,
  prefix: "Re:" | "Fwd:",
  pattern: RegExp
) => {
  const normalizedSubject = subject?.trim() ?? "";
  if (normalizedSubject === "") {
    return prefix;
  }
  if (pattern.test(normalizedSubject)) {
    return normalizedSubject;
  }
  return `${prefix} ${normalizedSubject}`;
};

const buildDraftAnchor = (
  message: Pick<MessageListItem, "id" | "threadId" | "messageHeaderId">,
  action: ComposeDraftAnchor["seededBy"]
): ComposeDraftAnchor | null => {
  const sourceMessageId = message.id?.trim();
  const sourceThreadId = message.threadId?.trim();

  if (!sourceMessageId || !sourceThreadId) {
    return null;
  }

  const sourceMessageHeaderId = message.messageHeaderId?.trim() ?? "";

  return {
    seededBy: action,
    sourceMessageHeaderId:
      sourceMessageHeaderId === ""
        ? undefined
        : message.messageHeaderId?.trim(),
    sourceMessageId,
    sourceThreadId,
  };
};

type QuoteAsset = {
  gmailAttachmentId: string;
  id: string;
  mimeType: string;
  name: string;
  size: number;
  sourceMessageId: string;
};

type QuoteFiles = {
  attachments: (QuoteAsset & { isInline: false })[];
  inlineImages: (QuoteAsset & { contentId: string; isInline: true })[];
};

export const buildComposeActionContent = ({
  action,
  authoredBodyText,
  message,
}: {
  action: ComposeDraftAnchor["seededBy"];
  authoredBodyText: string;
  message: ComposeQuoteSource &
    Pick<
      MessageListItem,
      "id" | "threadId" | "messageHeaderId" | "attachments" | "inlineImages"
    >;
}): QuoteFiles & {
  actionQuote: QuoteFiles & {
    forwardHtml: string;
    html: string;
    replyHtml: string;
  };
  bodyHtml: string;
  bodyText: string;
  draftAnchor: ComposeDraftAnchor | null;
  subject: string;
} => {
  const quotedImages = (message.inlineImages ?? []).map((image) => ({
    contentId: image.contentId,
    gmailAttachmentId: image.attachmentId,
    id: crypto.randomUUID(),
    isInline: true as const,
    mimeType: image.mimeType,
    name: image.fileName,
    size: image.size,
    sourceMessageId: message.id,
  }));
  const forwardedAttachments = (message.attachments ?? []).map(
    (attachment) => ({
      gmailAttachmentId: attachment.attachmentId,
      id: crypto.randomUUID(),
      isInline: false as const,
      mimeType: attachment.mimeType,
      name: attachment.fileName,
      size: attachment.size,
      sourceMessageId: message.id,
    })
  );
  const { replyHtml, replyText, forwardHtml, forwardText } =
    buildComposeMessageQuotes(message);
  const actionQuote = {
    attachments: action === "forward" ? forwardedAttachments : [],
    forwardHtml,
    html: action === "forward" ? forwardHtml : replyHtml,
    inlineImages: quotedImages,
    replyHtml,
  };
  const authoredHtml = textToComposeBodyHtml(authoredBodyText) || "<p></p>";
  return {
    actionQuote,
    attachments: actionQuote.attachments,
    bodyHtml: authoredHtml + actionQuote.html,
    bodyText:
      authoredBodyText + (action === "forward" ? forwardText : replyText),
    draftAnchor: buildDraftAnchor(message, action),
    inlineImages: quotedImages,
    subject:
      action === "forward"
        ? withSubjectPrefix(message.subject, "Fwd:", /^fwd?:/iu)
        : withSubjectPrefix(message.subject, "Re:", /^re:/iu),
  };
};

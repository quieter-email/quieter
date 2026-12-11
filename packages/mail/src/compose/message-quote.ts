import type { MessageListItem } from "../messages";
import { formatMessageDate } from "../thread-list";
import {
  composeHtmlHasVisibleContent,
  escapeComposeHtml,
  readComposeQuoteText,
} from "./body-html";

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
  const html = message.bodyHtml?.trim() ?? "";
  const plain = message.bodyText?.trim();
  const rendered = html && !plain ? readComposeQuoteText(html) : "";
  const text =
    plain || rendered || message.snippet?.trim() || "(No message content)";
  const bodyHtml =
    rendered || composeHtmlHasVisibleContent(html)
      ? html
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

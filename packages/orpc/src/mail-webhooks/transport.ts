import { ORPCError } from "@orpc/server";
import type { MailWebhookFields } from "@quieter/database/schema";
import { formatAttachmentSize } from "@quieter/mail/messages";
import { detectMailWebhookProvider } from "@quieter/mail/webhook";

import { isAllowedWebhookUrl } from "./staging";

type Provider = "discord" | "slack";

export type WebhookMessage = {
  attachments: { fileName: string; size: number }[];
  body: string;
  link: string;
  sender: string;
  subject: string;
};

export const checkedWebhookUrl = (provider: Provider, url: string): string => {
  if (detectMailWebhookProvider(url) !== provider) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Enter a valid incoming webhook URL for this service.",
    });
  }
  if (!isAllowedWebhookUrl(url)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Choose an approved test webhook for staging.",
    });
  }
  return url;
};

const mailText = (
  provider: Provider,
  message: WebhookMessage,
  fields: MailWebhookFields,
  limit: number
) => {
  const format = (value: string, max: number) => {
    const prefix = value
      .trim()
      .slice(0, max + 1)
      .replaceAll("\0", "\uFFFD")
      .toWellFormed();
    const escaped =
      provider === "slack"
        ? prefix
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
        : prefix.replaceAll("`", "ˋ");
    if (escaped.length <= max) {
      return escaped;
    }
    const clipped = escaped.slice(0, max - 1).replace(/\p{Surrogate}$/u, "");
    return `${provider === "slack" ? clipped.replace(/&[a-z]{0,3}$/u, "") : clipped}…`;
  };

  const lines: string[] = [];
  if (fields.sender && message.sender.trim()) {
    lines.push(`From: ${format(message.sender.replaceAll(/\s+/gu, " "), 180)}`);
  }
  if (fields.subject && message.subject.trim()) {
    lines.push(
      `Subject: ${format(message.subject.replaceAll(/\s+/gu, " "), 300)}`
    );
  }
  if (fields.attachments && message.attachments.length > 0) {
    lines.push("Attachments:");
    let remaining = limit - lines.join("\n").length;
    for (const [index, { fileName, size }] of message.attachments.entries()) {
      const name =
        format(fileName.replaceAll(/\s+/gu, " "), 100) || "Unnamed file";
      const item = `${name} (${formatAttachmentSize(size)})`;
      remaining -= item.length + 1;
      if (remaining < (fields.body ? 100 : 32)) {
        lines.push(`… and ${message.attachments.length - index} more`);
        break;
      }
      lines.push(item);
    }
  }
  if (fields.body && message.body.trim()) {
    lines.push(format(message.body, limit - lines.join("\n").length - 1));
  }
  return lines.join("\n");
};

const suppressEmbeds = 4;

export const buildWebhookRequest = (
  provider: Provider,
  url: string,
  fields: MailWebhookFields,
  message: WebhookMessage
): Request => {
  const target = checkedWebhookUrl(provider, url);
  const href =
    fields.link && provider === "slack"
      ? message.link.replaceAll("&", "&amp;")
      : message.link;
  const link =
    fields.link && href.length <= 1024 && /^https?:\/\/[^\s<>|`]+$/u.test(href)
      ? href
      : "";
  const discordLink = link ? `<${link}>` : "";
  // Discord counts the code fences and the newline before the link toward its content limit.
  const limit = provider === "discord" ? 2000 - discordLink.length - 9 : 3000;
  const text =
    mailText(provider, message, fields, limit) || (link ? "" : "New mail");
  const payload =
    provider === "discord"
      ? {
          allowed_mentions: { parse: [] },
          content: [text && `\`\`\`\n${text}\n\`\`\``, discordLink]
            .filter(Boolean)
            .join("\n"),
          flags: suppressEmbeds,
        }
      : {
          blocks: [
            text && { text: { text, type: "plain_text" }, type: "section" },
            link && {
              text: {
                text: `<${link}|Open in Quieter>`,
                type: "mrkdwn",
                verbatim: true,
              },
              type: "section",
            },
          ].filter(Boolean),
          unfurl_links: false,
          unfurl_media: false,
        };
  return new Request(provider === "discord" ? `${target}?wait=true` : target, {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
};

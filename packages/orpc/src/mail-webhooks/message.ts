import { db } from "@quieter/database/client";
import {
  gmailCapturedMessage,
  managedMailAttachment,
  managedMailMessage,
} from "@quieter/database/schema";
import type { MailWebhookFields } from "@quieter/database/schema";
import { requireServerEnv } from "@quieter/env/server";
import { createRenderedMailBodyText } from "@quieter/mail/capture";
import { decodeMimeHeaderValue } from "@quieter/mail/message-content";
import {
  getMailConversationFolder,
  getMessageWebUrl,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";
import { and, eq, isNull } from "drizzle-orm";

import { hydrateGmailCapturedSnapshot } from "../gmail-captured-body";
import {
  managedAllMailCondition,
  managedVisibleAttachment,
} from "../managed-mail/messages/visibility";
import type { WebhookMessage } from "./transport";

export const loadWebhookMessage = async (
  provider: "gmail" | "managed",
  { mailboxId, fields }: { mailboxId: string; fields: MailWebhookFields },
  messageId: string
): Promise<WebhookMessage | null> => {
  const origin = requireServerEnv("BETTER_AUTH_URL");
  if (provider === "gmail") {
    const [row] = await db
      .select({
        bodyObject: gmailCapturedMessage.bodyObject,
        snapshot: gmailCapturedMessage.snapshot,
      })
      .from(gmailCapturedMessage)
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, mailboxId),
          eq(gmailCapturedMessage.messageId, messageId),
          isNull(gmailCapturedMessage.deletedAt)
        )
      );
    const message = row?.snapshot;
    if (
      !message ||
      getMailConversationFolder(message) !== "active" ||
      message.labelIds.includes(MAILBOX_LABELS.sent)
    ) {
      return null;
    }
    const body = fields.body
      ? await hydrateGmailCapturedSnapshot({ ...row, mailboxId, messageId })
      : null;
    return {
      attachments: message.attachments,
      body:
        body?.bodyText?.trim() ||
        (body?.bodyHtml ? createRenderedMailBodyText(body.bodyHtml) : ""),
      link: getMessageWebUrl(origin, {
        mailboxId,
        messageId,
        threadId: message.threadId,
      }),
      sender:
        decodeMimeHeaderValue(
          message.headers.find((h) => h.name.toLowerCase() === "from")?.value
        ) ?? "",
      subject:
        decodeMimeHeaderValue(
          message.headers.find((h) => h.name.toLowerCase() === "subject")?.value
        ) ?? "",
    };
  }
  const [message] = await db
    .select({
      ...(fields.body
        ? {
            body: managedMailMessage.bodyText,
            rendered: managedMailMessage.renderedBodyText,
          }
        : {}),
      sender: managedMailMessage.from,
      subject: managedMailMessage.subject,
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, mailboxId),
        eq(managedMailMessage.id, messageId),
        eq(managedMailMessage.direction, "inbound"),
        managedAllMailCondition
      )
    );
  if (message === undefined) {
    return null;
  }
  const attachments = fields.attachments
    ? await db
        .select({
          fileName: managedMailAttachment.fileName,
          size: managedMailAttachment.size,
        })
        .from(managedMailAttachment)
        .where(
          and(
            eq(managedMailAttachment.mailboxId, mailboxId),
            eq(managedMailAttachment.messageId, messageId),
            managedVisibleAttachment
          )
        )
        .orderBy(managedMailAttachment.partIndex)
    : [];
  return {
    attachments,
    body: message.body?.trim() || message.rendered || "",
    link: getMessageWebUrl(origin, {
      mailboxId,
      messageId,
      threadId: message.threadId,
    }),
    sender: message.sender,
    subject: message.subject ?? "",
  };
};

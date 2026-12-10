import MailComposer from "nodemailer/lib/mail-composer";

import { composeHtmlHasVisibleContent } from "./compose/body-html";
import { serializeOtpToken } from "./otp-token";
import { assertRawMailSender } from "./raw-message";
import {
  getSendEnvelopeAddressList,
  normalizeSendHeaders,
  parseSendSender,
  sendAttachmentListResourcesSchema,
} from "./send";
import type { SendHeader, SendMessageInput } from "./send";

type BuiltSendMimeMessage = {
  attachmentSizeBytes: number;
  attachments: {
    contentId?: string | null;
    fileName: string;
    inline: boolean;
    mimeType: string;
    size: number;
  }[];
  bcc: string[];
  bodyHtml: string | undefined;
  cc: string[];
  fromAddress: string;
  headers: SendHeader[];
  messageHeaderId: string;
  raw: string;
  rawSizeBytes: number;
  replyTo: string[];
  to: string[];
};

export const buildSendMimeMessage = async (
  message: SendMessageInput,
  options?: {
    htmlTransform?: (html: string) => string;
    messageId?: string;
    sentAt?: Date;
  }
): Promise<BuiltSendMimeMessage> => {
  sendAttachmentListResourcesSchema.parse(message.attachments);
  const sender = parseSendSender(message.from);
  if (sender === null) {
    throw new Error("Enter a single sender email address.");
  }
  const fromAddress = sender.address;
  const domain = fromAddress.split("@").at(1) ?? "quieter.email";
  const messageHeaderId =
    options?.messageId ?? `<${crypto.randomUUID()}@${domain}>`;
  const headers = normalizeSendHeaders(message.headers);
  if (message.otpToken) {
    headers.push({
      name: "OTP-Token",
      value: serializeOtpToken(message.otpToken),
    });
  }
  const attachments = message.attachments.map((attachment) => ({
    bytes: Buffer.from(attachment.content, "base64"),
    contentId: attachment.contentId ?? null,
    fileName: attachment.filename,
    inline: attachment.disposition === "inline",
    mimeType: attachment.contentType,
  }));
  const html =
    message.html !== undefined && composeHtmlHasVisibleContent(message.html)
      ? message.html
      : undefined;
  const raw = await new MailComposer({
    attachments: attachments.map((attachment) => ({
      cid: attachment.contentId ?? undefined,
      content: attachment.bytes,
      contentDisposition: attachment.inline ? "inline" : "attachment",
      contentType: attachment.mimeType,
      filename: attachment.fileName,
    })),
    cc: message.cc,
    date: options?.sentAt ?? new Date(),
    disableFileAccess: true,
    disableUrlAccess: true,
    from: sender,
    headers: headers.map(({ name, value }) => ({
      key: name,
      value:
        name.toLowerCase() === "otp-token"
          ? { foldLines: true, prepared: true, value }
          : value,
    })),
    html:
      options?.htmlTransform && html !== undefined
        ? options.htmlTransform(html)
        : html,
    messageId: messageHeaderId,
    newline: "\r\n",
    replyTo: message.replyTo,
    subject: message.subject,
    text: message.text,
    to: message.to,
  })
    .compile()
    .build();
  await assertRawMailSender(raw, fromAddress);
  return {
    attachmentSizeBytes: attachments.reduce(
      (total, attachment) => total + attachment.bytes.byteLength,
      0
    ),
    attachments: attachments.map(({ bytes, ...attachment }) => ({
      ...attachment,
      size: bytes.byteLength,
    })),
    bcc: getSendEnvelopeAddressList(message.bcc),
    bodyHtml: html,
    cc: getSendEnvelopeAddressList(message.cc),
    fromAddress,
    headers,
    messageHeaderId,
    raw: raw.toString("utf-8"),
    rawSizeBytes: raw.byteLength,
    replyTo: getSendEnvelopeAddressList(message.replyTo),
    to: getSendEnvelopeAddressList(message.to),
  };
};

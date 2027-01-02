import PostalMime, { addressParser } from "postal-mime";
import type { Address } from "postal-mime";
import { z } from "zod";

import { formatMailSender } from "./compose/sender";
import { parseSendSender } from "./send";
import { createMailSnippet } from "./snippet";

export const assertRawMailSender = async (
  raw: string | Uint8Array,
  expectedSender: string
): Promise<string> => {
  const expected = parseSendSender(expectedSender);
  const parsed = await PostalMime.parse(raw);
  const fromHeaders = parsed.headers.filter(({ key }) => key === "from");
  const sender =
    fromHeaders.length === 1
      ? parseSendSender(fromHeaders[0]?.value ?? "")
      : null;
  if (
    expected === null ||
    sender === null ||
    sender.address !== expected.address ||
    parsed.from?.address?.toLowerCase() !== expected.address
  ) {
    throw new Error("The message sender does not match its sender identity.");
  }
  return expected.address;
};

export type ParsedRawMailMessage = {
  attachments: {
    contentId?: string;
    fileName: string;
    inline: boolean;
    mimeType: string;
    size: number;
  }[];
  bcc?: string;
  bodyHtml?: string;
  bodyText?: string;
  cc?: string;
  date?: Date;
  from: string;
  headers: { name: string; value: string }[];
  inReplyTo?: string;
  messageHeaderId?: string;
  references?: string;
  replyTo?: string;
  snippet?: string;
  subject?: string;
  to?: string;
};

export type ParsedRawMailAttachment = {
  content: Uint8Array;
  contentId?: string;
  fileName: string;
  inline: boolean;
  mimeType: string;
};

const toOptionalTrimmed = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
};

export const parseIncomingSenderAddress = (from: string): string | null => {
  if (/[<>]/u.test(from) && !/^[^<>]*<[^<>]+>[^<>]*$/u.test(from)) {
    return null;
  }
  const addresses = addressParser(from);
  const [sender] = addresses;
  if (addresses.length !== 1 || sender === undefined || sender.group) {
    return null;
  }
  const address = z.email().safeParse(sender.address.trim().toLowerCase());
  return address.success ? address.data : null;
};

export const parseRawMailSender = (
  value: string
): { address: string; name: string } | null => {
  const addresses = addressParser(value, { flatten: true });
  const [sender] = addresses;
  if (addresses.length !== 1 || sender === undefined || sender.group) {
    return null;
  }
  return { address: sender.address, name: sender.name };
};

const flattenAddress = (address: Address): string[] =>
  address.group
    ? address.group.map(formatMailSender)
    : [formatMailSender(address)];

const formatAddresses = (addresses: Address[] | undefined) => {
  const value =
    addresses === undefined
      ? ""
      : addresses.flatMap(flattenAddress).join(", ").trim();
  return value.length > 0 ? value : undefined;
};

const formatAddress = (address: Address | undefined): string | undefined => {
  if (address === undefined) {
    return undefined;
  }

  const value = flattenAddress(address).join(", ").trim();
  return value.length > 0 ? value : undefined;
};

const normalizeBody = (value: string | undefined) => toOptionalTrimmed(value);

export const parseRawMailMessage = async (
  rawMessage: string | ArrayBuffer | Uint8Array | Buffer,
  { fallbackFrom }: { fallbackFrom?: string } = {}
): Promise<ParsedRawMailMessage> => {
  const email = await PostalMime.parse(rawMessage);
  const from =
    formatAddress(email.from) ?? formatAddress(email.sender) ?? fallbackFrom;

  if (from === undefined) {
    throw new Error("Mail message does not contain a sender.");
  }

  const parsedDate =
    email.date !== undefined && email.date.length > 0
      ? new Date(email.date)
      : undefined;

  return {
    attachments: email.attachments.map((attachment, index) => ({
      contentId: toOptionalTrimmed(attachment.contentId)?.replaceAll(
        /^<|>$/gu,
        ""
      ),
      fileName:
        toOptionalTrimmed(attachment.filename ?? undefined) ??
        `attachment-${index + 1}`,
      inline: attachment.disposition === "inline",
      mimeType:
        toOptionalTrimmed(attachment.mimeType) ?? "application/octet-stream",
      size:
        typeof attachment.content === "string"
          ? new TextEncoder().encode(attachment.content).byteLength
          : attachment.content.byteLength,
    })),
    bcc: formatAddresses(email.bcc),
    bodyHtml: normalizeBody(email.html),
    bodyText: normalizeBody(email.text),
    cc: formatAddresses(email.cc),
    date:
      parsedDate !== undefined && !Number.isNaN(parsedDate.getTime())
        ? parsedDate
        : undefined,
    from,
    headers: email.headers.map((header) => ({
      name: header.originalKey,
      value: header.value,
    })),
    inReplyTo: toOptionalTrimmed(email.inReplyTo),
    messageHeaderId: toOptionalTrimmed(email.messageId),
    references: toOptionalTrimmed(email.references),
    replyTo: formatAddresses(email.replyTo),
    snippet: createMailSnippet({ bodyHtml: email.html, bodyText: email.text }),
    subject: toOptionalTrimmed(email.subject),
    to: formatAddresses(email.to),
  };
};

export const parseRawMailAttachments = async (
  rawMessage: string | ArrayBuffer | Uint8Array | Buffer
): Promise<ParsedRawMailAttachment[]> => {
  const email = await PostalMime.parse(rawMessage);
  return email.attachments.map((attachment, index) => ({
    content:
      typeof attachment.content === "string"
        ? new TextEncoder().encode(attachment.content)
        : new Uint8Array(attachment.content),
    contentId: toOptionalTrimmed(attachment.contentId)?.replaceAll(
      /^<|>$/gu,
      ""
    ),
    fileName:
      toOptionalTrimmed(attachment.filename ?? undefined) ??
      `attachment-${index + 1}`,
    inline: attachment.disposition === "inline",
    mimeType:
      toOptionalTrimmed(attachment.mimeType) ?? "application/octet-stream",
  }));
};

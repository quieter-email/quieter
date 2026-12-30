import { addressParser } from "postal-mime";
import { z } from "zod";

import { extractMailAddress } from "./compose/schema";
import { mailCorrelationMetadataSchema } from "./delivery";
import {
  otpTokenSchema,
  parseOtpTokenHeaders,
  serializeOtpToken,
} from "./otp-token";
import { sendIdempotencyKeySchema } from "./public-api";

export { sendMessageResultSchema } from "./delivery";
export type { SendMessageResult } from "./delivery";

export { SEND_API_PATH } from "./public-api";

const MAX_SEND_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SEND_DETAILS_BYTES = 64 * 1024;
export const MAX_SEND_PAYLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_SEND_ATTACHMENTS = 100;
export const MAX_SEND_ATTACHMENT_METADATA_LENGTH = 998;

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u;
// Nodemailer folds at 76 columns and can extend through an unbroken segment.
const MAX_UNFOLDABLE_HEADER_SEGMENT_LENGTH = 998 - 76;
const STRUCTURAL_HEADER_NAMES = new Set([
  "bcc",
  "cc",
  "content-transfer-encoding",
  "content-type",
  "date",
  "from",
  "in-reply-to",
  "message-id",
  "mime-version",
  "references",
  "reply-to",
  "subject",
  "to",
]);

const hasHeaderInjection = (value: string) => /[\r\n]/u.test(value);

export const parseSendSender = (
  value: string
): { address: string; name: string } | null => {
  if (/\p{Cc}/u.test(value)) {
    return null;
  }
  const normalized = value.trim();
  const angleStart = normalized.lastIndexOf("<");
  let mailbox = normalized;
  if (angleStart !== -1) {
    const displayName = normalized.slice(0, angleStart).trimEnd();
    if (
      !normalized.endsWith(">") ||
      !/^(?:"(?:[^"\\]|\\.)*"|[^<>"(),:;\\]*)$/u.test(displayName)
    ) {
      return null;
    }
    mailbox = normalized.slice(angleStart + 1, -1);
  }
  const address = mailbox.trim().toLowerCase();
  if (!z.email().safeParse(address).success) {
    return null;
  }
  const addresses = addressParser(normalized);
  const [sender] = addresses;
  if (
    addresses.length !== 1 ||
    sender === undefined ||
    sender.group ||
    sender.address.toLowerCase() !== address
  ) {
    return null;
  }
  return { address, name: sender.name };
};

const isSafeHeaderName = (name: string) => HEADER_NAME_PATTERN.test(name);

export const isValidBase64 = (value: string): boolean => {
  const normalized = value.replaceAll(/\s+/gu, "");
  if (
    normalized.length === 0 ||
    normalized.length % 4 !== 0 ||
    !BASE64_PATTERN.test(normalized)
  ) {
    return false;
  }

  return true;
};

const sendHeaderNameSchema = z
  .string()
  .refine(
    (name) =>
      isSafeHeaderName(name) &&
      !STRUCTURAL_HEADER_NAMES.has(name.toLowerCase()),
    {
      message: "Header name is not allowed.",
    }
  );

const sendHeaderValueSchema = z
  .string()
  .refine((value) => !hasHeaderInjection(value), {
    message: "Header values cannot contain line breaks.",
  });

const addressListSchema = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => (Array.isArray(value) ? value : [value]))
  .pipe(
    z.array(z.string().trim().min(1)).min(1, "Add at least one recipient.")
  );

const headerSchema = z.union([
  z.record(sendHeaderNameSchema, sendHeaderValueSchema),
  z.array(
    z.object({
      name: sendHeaderNameSchema,
      value: sendHeaderValueSchema,
    })
  ),
]);

export const sendAttachmentSchema = z.object({
  content: z
    .string()
    .min(1)
    .refine(isValidBase64, "Attachment content must be base64 encoded."),
  contentId: z
    .string()
    .max(MAX_SEND_ATTACHMENT_METADATA_LENGTH)
    .trim()
    .min(1)
    .refine((value) => !hasHeaderInjection(value), {
      message: "Attachment content IDs cannot contain line breaks.",
    })
    .optional(),
  contentType: z
    .string()
    .max(MAX_SEND_ATTACHMENT_METADATA_LENGTH)
    .trim()
    .min(1)
    .refine((value) => !hasHeaderInjection(value), {
      message: "Attachment content types cannot contain line breaks.",
    })
    .default("application/octet-stream"),
  disposition: z.enum(["attachment", "inline"]).default("attachment"),
  filename: z
    .string()
    .max(MAX_SEND_ATTACHMENT_METADATA_LENGTH)
    .trim()
    .min(1)
    .refine((value) => !hasHeaderInjection(value), {
      message: "Attachment filenames cannot contain line breaks.",
    }),
});

export const sendAttachmentListResourcesSchema = z
  .array(
    sendAttachmentSchema.pick({
      contentId: true,
      contentType: true,
      filename: true,
    })
  )
  .max(MAX_SEND_ATTACHMENTS);

/** What the mail provider accepts. Anything else would be refused later. */
const sendTagTextSchema = z
  .string()
  .trim()
  .regex(/^[\w-]{0,256}$/u, {
    message:
      "Tags can use up to 256 letters, numbers, underscores, and dashes.",
  });

export const sendTagSchema = z.object({
  name: sendTagTextSchema.min(1),
  value: sendTagTextSchema,
});

export const sendMessageInputSchema = z
  .object({
    attachments: z
      .array(sendAttachmentSchema)
      .max(MAX_SEND_ATTACHMENTS)
      .default([]),
    bcc: addressListSchema.optional(),
    cc: addressListSchema.optional(),
    from: z
      .string()
      .min(1)
      .refine((value) => parseSendSender(value) !== null, {
        message:
          "Enter a single sender email address, optionally with a display name.",
      })
      .trim(),
    headers: headerSchema.optional(),
    html: z.string().min(1).optional(),
    idempotencyKey: sendIdempotencyKeySchema.optional(),
    metadata: mailCorrelationMetadataSchema.optional(),
    openTracking: z.boolean().optional(),
    otpToken: otpTokenSchema.optional(),
    replyTo: addressListSchema.optional(),
    subject: z.string().trim().min(1),
    tags: z.array(sendTagSchema).default([]),
    text: z.string().min(1),
    to: addressListSchema,
  })
  .refine(
    (input) =>
      (input.html !== undefined && input.html.length > 0) ||
      input.attachments.every(
        (attachment) => attachment.disposition !== "inline"
      ),
    {
      message: "Inline attachments require an html body.",
      path: ["attachments"],
    }
  )
  .superRefine((input, ctx) => {
    const encoder = new TextEncoder();
    if (
      encoder.encode(input.text).length +
        encoder.encode(input.html ?? "").length >
      MAX_SEND_BODY_BYTES
    ) {
      ctx.addIssue({
        code: "custom",
        message: "The text and html together can be up to 2 MB.",
        path: [input.html === undefined ? "text" : "html"],
      });
    }
    const details = JSON.stringify([
      input.from,
      input.to,
      input.cc,
      input.bcc,
      input.headers,
      input.metadata,
      input.replyTo,
      input.subject,
      input.tags,
    ]);
    if (encoder.encode(details).length > MAX_SEND_DETAILS_BYTES) {
      ctx.addIssue({
        code: "custom",
        message:
          "The addresses, subject, headers, tags and metadata together can be up to 64 KB.",
        path: ["headers"],
      });
    }
    const headers = Array.isArray(input.headers)
      ? input.headers
      : Object.entries(input.headers ?? {}).map(([name, value]) => ({
          name,
          value,
        }));
    const otpHeaders = headers.filter(
      ({ name }) => name.toLowerCase() === "otp-token"
    );
    if (otpHeaders.length > 1 || (input.otpToken && otpHeaders.length > 0)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Provide exactly one OTP token, using otpToken or a custom header.",
        path: ["headers"],
      });
    } else if (otpHeaders.length === 1 && !parseOtpTokenHeaders(otpHeaders)) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid OTP-Token header.",
        path: ["headers"],
      });
    }
    const validOtp = otpTokenSchema.safeParse(input.otpToken);
    const otpValue = validOtp.success
      ? serializeOtpToken(validOtp.data)
      : otpHeaders[0]?.value;
    if (
      otpValue
        ?.split(/[\t ]/u)
        .some((part) => part.length > MAX_UNFOLDABLE_HEADER_SEGMENT_LENGTH)
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "OTP-Token contains a value too long for an email header line.",
        path: [input.otpToken ? "otpToken" : "headers"],
      });
    }
    if (
      headers.some(
        ({ name, value }) =>
          name.toLowerCase() === "list-unsubscribe" &&
          value
            .split(/[\t ]/u)
            .some((part) => part.length > MAX_UNFOLDABLE_HEADER_SEGMENT_LENGTH)
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "List-Unsubscribe contains a URL too long for an email header line.",
        path: ["headers"],
      });
    }
    const addressFields = [
      ["from", [input.from]],
      ["to", input.to],
      ["cc", input.cc ?? []],
      ["bcc", input.bcc ?? []],
      ["replyTo", input.replyTo ?? []],
    ] as const;

    for (const [field, values] of addressFields) {
      for (const value of values) {
        const address = extractMailAddress(value);
        if (!z.email().safeParse(address).success) {
          ctx.addIssue({
            code: "custom",
            message: "Enter a valid email address.",
            path: [field],
          });
        }
      }
    }
  });

export type SendAttachmentInput = z.infer<typeof sendAttachmentSchema>;
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;
export type SendMessageRequest = z.input<typeof sendMessageInputSchema>;
export type SendTagInput = z.infer<typeof sendTagSchema>;

export type SendHeader = {
  name: string;
  value: string;
};

export const normalizeSendHeaders = (
  headers: SendMessageInput["headers"]
): SendHeader[] => {
  if (!headers) {
    return [];
  }

  if (Array.isArray(headers)) {
    return headers.map((header) => ({
      name: header.name.trim(),
      value: header.value.trim(),
    }));
  }

  return Object.entries(headers).map(([name, value]) => ({
    name: name.trim(),
    value: value.trim(),
  }));
};

export const getSendEnvelopeAddress = (value: string): string =>
  extractMailAddress(value).trim().toLowerCase();

export const getSendEnvelopeAddressList = (
  values: readonly string[] | undefined
): string[] => [
  ...new Set((values ?? []).map(getSendEnvelopeAddress).filter(Boolean)),
];

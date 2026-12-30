import { z } from "zod";

import { followUpReminderIntentSchema } from "../reminders";
import { getUnresolvedSnippetFields } from "./snippet-variables";

export {
  getSnippetFieldLabel,
  getSnippetMarkers,
  getUnresolvedSnippetFields,
  resolveSnippetVariables,
} from "./snippet-variables";
export type { SnippetContextValues } from "./snippet-variables";

const normalizeMailAddressValue = (value: string | undefined) =>
  value?.replaceAll(/\r?\n\s+/gu, " ").trim() ?? "";

const BIDI_CONTROL_PATTERN = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

const previewMailAddress = (value: string) => {
  const normalized = normalizeMailAddressValue(value);
  if (normalized.length <= 48) {
    return normalized;
  }

  return `${normalized.slice(0, 45).trimEnd()}...`;
};

export const splitMailAddressList = (value: string | undefined): string[] => {
  const normalized = normalizeMailAddressValue(value);
  if (!normalized) {
    return [];
  }

  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;
  let isEscaping = false;

  for (const character of normalized) {
    if (isEscaping) {
      current += character;
      isEscaping = false;
      continue;
    }

    if (inQuotes && character === "\\") {
      current += character;
      isEscaping = true;
      continue;
    }

    if (character === '"') {
      inQuotes = !inQuotes;
      current += character;
      continue;
    }

    if (!inQuotes && character === "<") {
      angleDepth += 1;
      current += character;
      continue;
    }

    if (!inQuotes && character === ">" && angleDepth > 0) {
      angleDepth -= 1;
      current += character;
      continue;
    }

    if (
      !inQuotes &&
      angleDepth === 0 &&
      (character === "," || character === ";" || character === "\n")
    ) {
      const nextPart = current.trim();
      if (nextPart) {
        parts.push(nextPart);
      }
      current = "";
      continue;
    }

    current += character;
  }

  const finalPart = current.trim();
  if (finalPart) {
    parts.push(finalPart);
  }

  return parts;
};

export const extractMailAddress = (value: string): string => {
  const normalized = normalizeMailAddressValue(value);
  if (!normalized) {
    return "";
  }

  const angleStart = normalized.lastIndexOf("<");
  if (angleStart === -1 || !normalized.endsWith(">")) {
    return normalized;
  }

  const displayName = normalized.slice(0, angleStart).trimEnd();
  const address = normalized.slice(angleStart + 1, -1);
  if (
    address.length > 0 &&
    !/[<>]/u.test(address) &&
    (/^"(?:[^"\\]|\\.)*"$/u.test(displayName) ||
      /^[^<>"\r\n]*$/u.test(displayName))
  ) {
    return normalizeMailAddressValue(address);
  }

  return normalized;
};

export const getCanonicalMailAddressList = (
  value: string | undefined
): string[] => [
  ...new Set(
    splitMailAddressList(value)
      .map((entry) =>
        extractMailAddress(entry)
          .replaceAll(BIDI_CONTROL_PATTERN, "")
          .trim()
          .toLowerCase()
      )
      .filter(Boolean)
  ),
];

export const getMailAddressKey = (value: string): string => {
  const address = extractMailAddress(value).trim().toLowerCase();
  if (address) {
    return address;
  }

  return normalizeMailAddressValue(value).toLowerCase();
};

export const dedupeAddresses = (
  values: readonly string[],
  existing: readonly string[] = []
): string[] => {
  const seen = new Set(existing.map(getMailAddressKey));
  const deduped: string[] = [];

  for (const value of values) {
    const normalized = value.trim();
    if (!normalized) {
      continue;
    }
    const addressKey = getMailAddressKey(normalized);
    if (seen.has(addressKey)) {
      continue;
    }
    seen.add(addressKey);
    deduped.push(normalized);
  }

  return deduped;
};

export const findInvalidMailAddresses = (value: string | undefined): string[] =>
  splitMailAddressList(value).filter(
    (entry) =>
      !z
        .email("Enter a valid email address.")
        .safeParse(extractMailAddress(entry)).success
  );

export const formatInvalidMailAddressMessage = (
  invalidEntries: readonly string[]
): string => {
  const preview = invalidEntries
    .slice(0, 2)
    .map((entry) => `"${previewMailAddress(entry)}"`);

  if (invalidEntries.length === 1) {
    return `${preview[0]} is not a valid email address.`;
  }

  const suffix =
    invalidEntries.length > 2 ? ` and ${invalidEntries.length - 2} more` : "";
  return `These addresses are invalid: ${preview.join(", ")}${suffix}.`;
};

const MAX_RECIPIENT_FIELD_LENGTH = 100_000;

export const composeRecipientFieldSchema = z
  .string()
  .max(MAX_RECIPIENT_FIELD_LENGTH, "Remove some recipients.")
  .superRefine((value, ctx) => {
    const invalidEntries = findInvalidMailAddresses(value);
    if (invalidEntries.length === 0) {
      return;
    }

    ctx.addIssue({
      code: "custom",
      message: formatInvalidMailAddressMessage(invalidEntries),
    });
  });

export const composeRecipientFieldsSchema = z.object({
  bcc: composeRecipientFieldSchema,
  cc: composeRecipientFieldSchema,
  to: composeRecipientFieldSchema,
});

export const composeDraftSeededBySchema = z.enum([
  "reply",
  "reply-all",
  "forward",
]);

const MAX_ID_LENGTH = 1000;

export const composeDraftAnchorSchema = z.object({
  seededBy: composeDraftSeededBySchema,
  sourceMessageHeaderId: z.string().max(MAX_ID_LENGTH).optional(),
  sourceMessageId: z.string().max(MAX_ID_LENGTH),
  sourceThreadId: z.string().max(MAX_ID_LENGTH),
});

export type ComposeDraftSeededBy = z.infer<typeof composeDraftSeededBySchema>;
export type ComposeDraftAnchor = z.infer<typeof composeDraftAnchorSchema>;

export const QUIETER_DRAFT_HEADER_NAMES = {
  recipients: "X-Quieter-Draft-Recipients",
  seededBy: "X-Quieter-Seeded-By",
  sourceMessageHeaderId: "X-Quieter-Source-Message-Header-Id",
  sourceMessageId: "X-Quieter-Source-Message-Id",
  sourceThreadId: "X-Quieter-Source-Thread-Id",
} as const;

export const composeSenderNameSchema = z
  .string()
  .regex(/^[^\r\n]*$/u, "Sender names cannot contain line breaks.")
  .trim()
  .max(120, "Keep the sender name under 120 characters.");

const composeSenderAddressSchema = z.string().max(1000);
const composeSubjectSchema = z.string().max(10_000, "Shorten the subject.");

export const composeDraftFormValuesSchema = z.object({
  bcc: composeRecipientFieldSchema,
  bodyHtml: z.string(),
  bodyText: z.string(),
  cc: composeRecipientFieldSchema,
  senderAddress: composeSenderAddressSchema,
  senderName: composeSenderNameSchema,
  subject: composeSubjectSchema,
  to: composeRecipientFieldSchema,
});

const MIME_OWNED_HEADER_NAMES = new Set([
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

const composeHeaderSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u)
    .refine((name) => !MIME_OWNED_HEADER_NAMES.has(name.toLowerCase()), {
      message: "Header name is reserved for the MIME message.",
    }),
  value: z
    .string()
    .trim()
    .max(998)
    .refine(
      (value) => !/[\r\n]/u.test(value),
      "Header values cannot contain line breaks."
    ),
});

export const composeSendFormValuesSchema =
  composeDraftFormValuesSchema.superRefine((value, ctx) => {
    if (splitMailAddressList(value.to).length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Add at least one recipient in To.",
        path: ["to"],
      });
    }
    const previous: string[] = [];
    for (const field of ["to", "cc", "bcc"] as const) {
      const entries = splitMailAddressList(value[field]);
      if (dedupeAddresses(entries, previous).length !== entries.length) {
        ctx.addIssue({
          code: "custom",
          message: "Remove duplicate recipients before sending.",
          path: [field],
        });
      }
      previous.push(...entries);
    }
  });

const mimeHeaderValueSchema = z
  .string()
  .max(998)
  .regex(/^[^\r\n]*$/u, "Header values cannot contain line breaks.");

const MAX_COMPOSE_FILES = 500;

const composeAttachmentSchema = z.object({
  contentId: mimeHeaderValueSchema.nullable().optional(),
  file: z.file().optional(),
  fileName: z.string().optional(),
  gmailAttachmentId: z.string().optional(),
  id: z.string(),
  isInline: z.boolean(),
  mimeType: mimeHeaderValueSchema,
  name: z.string(),
  size: z.number(),
  sourceMessageId: z.string().optional(),
});

const composeInlineImageSchema = z.object({
  contentId: mimeHeaderValueSchema,
  file: z.file().optional(),
  gmailAttachmentId: z.string().optional(),
  id: z.string(),
  isInline: z.boolean().optional(),
  mimeType: mimeHeaderValueSchema,
  name: z.string(),
  size: z.number(),
  sourceMessageId: z.string().optional(),
});

export const composeSnippetSourceSchema = z.object({
  bodyHtml: z.string().max(1024 * 1024),
  bodyText: z.string().max(1024 * 1024),
});

const MAX_COMPOSE_BODY_LENGTH = 2 * 1024 * 1024;

export const composeDraftInputSchema = z.object({
  attachments: z.array(composeAttachmentSchema).max(MAX_COMPOSE_FILES),
  baseRevision: z.string().max(MAX_ID_LENGTH).optional(),
  bodyHtml: z.string().max(MAX_COMPOSE_BODY_LENGTH),
  bodyText: z.string().max(MAX_COMPOSE_BODY_LENGTH),
  draftAnchor: composeDraftAnchorSchema.nullable().optional(),
  draftId: z.string().max(MAX_ID_LENGTH).nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  followUpReminder: followUpReminderIntentSchema.optional(),
  headers: z.array(composeHeaderSchema).max(32).optional(),
  inlineImages: z.array(composeInlineImageSchema).max(MAX_COMPOSE_FILES),
  lastSavedAt: z.number().nullable().optional(),
  localId: z.string().max(MAX_ID_LENGTH),
  messageId: z.string().max(MAX_ID_LENGTH).nullable().optional(),
  recipients: composeRecipientFieldsSchema,
  replyContext: z
    .object({
      messageHeaderId: mimeHeaderValueSchema.optional(),
      references: z.array(mimeHeaderValueSchema).max(1000).default([]),
      threadId: z.string().max(MAX_ID_LENGTH),
    })
    .nullable()
    .optional(),
  saveStatus: z.string(),
  sendOperationId: z.uuid().optional(),
  sendUncertain: z.boolean().optional(),
  senderAddress: composeSenderAddressSchema.trim().optional(),
  senderName: composeSenderNameSchema.optional(),
  snippetSource: composeSnippetSourceSchema.optional(),
  subject: composeSubjectSchema,
  updatedAt: z.number(),
});

const draftRecipientFieldSchema = z
  .string()
  .max(MAX_RECIPIENT_FIELD_LENGTH, "Remove some recipients.");

export const composeDraftRecipientFieldsSchema = z.object({
  bcc: draftRecipientFieldSchema,
  cc: draftRecipientFieldSchema,
  to: draftRecipientFieldSchema,
});

export type ComposeDraftRecipients = z.infer<
  typeof composeDraftRecipientFieldsSchema
>;

export const hasUnfinishedDraftRecipients = (
  recipients: ComposeDraftRecipients
): boolean =>
  Object.values(recipients).some(
    (value) =>
      value.trim() !== "" &&
      (/[;,]\s*$/u.test(value) ||
        splitMailAddressList(value).length === 0 ||
        findInvalidMailAddresses(value).length > 0)
  );

export const composeSaveDraftInputSchema = composeDraftInputSchema.extend({
  recipients: composeDraftRecipientFieldsSchema,
});

export const composeMessageEnvelopeSchema = composeDraftInputSchema.superRefine(
  (value, ctx) => {
    if (splitMailAddressList(value.recipients.to).length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Add at least one recipient in To.",
        path: ["recipients", "to"],
      });
    }
  }
);

export const composeMessageInputSchema =
  composeMessageEnvelopeSchema.superRefine((value, ctx) => {
    if (!value.draftAnchor && getUnresolvedSnippetFields(value).length > 0) {
      ctx.addIssue({
        code: "custom",
        message: "Complete the marked snippet fields before sending.",
        path: ["bodyHtml"],
      });
    }
  });

export const composeSendDraftInputSchema = composeMessageInputSchema;

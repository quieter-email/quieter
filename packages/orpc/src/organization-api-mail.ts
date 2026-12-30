import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  mailbox,
  organizationApiMailAttachment,
  organizationApiMailMessage,
  organizationMailDeliveryRecipient,
  organizationMailboxPreferences,
} from "@quieter/database/schema";
import type { OrganizationMailDeliveryStatus } from "@quieter/database/schema";
import { extractMailAddress } from "@quieter/mail/compose/schema";
import type { MailCorrelationMetadata } from "@quieter/mail/delivery";
import {
  MAILBOX_LABELS,
  parseOrganizationApiMailboxId,
} from "@quieter/mail/messages";
import type {
  ListMessagesPageResult,
  MessageInspectorResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/mail/messages";
import type { SendHeader } from "@quieter/mail/send";
import { getSenderAvatarUrls } from "@quieter/mail/sender-avatar";
import { createMailSnippet } from "@quieter/mail/snippet";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, ilike, inArray, lt, or } from "drizzle-orm";

import {
  assertUserCanManageOrganizationSettings,
  assertUserOrganizationMember,
} from "./mail-domain/service";
import { createManagedMailbox } from "./mailbox/managed-grants";
import {
  effectiveMailboxPreference,
  managedMailboxPreferenceDefaultsJoin,
} from "./mailbox/preference-values";
import { setManagedMailboxPreference } from "./mailbox/preference-writes";
import { readStoredAttachments } from "./managed-mail/messages/attachments";
import { recordOutboundManagedMessageForSender } from "./managed-mail/messages/outbound";
import type { RawMailObjectReference } from "./managed-mail/messages/raw-object";
import {
  createManagedMessageSearchText,
  normalizeManagedSearchValue,
} from "./managed-mail/search/normalization";
import {
  getOrganizationMailDelivery,
  transactionalRecipients,
  unobservedRecipients,
} from "./organization-mail-delivery";

const API_MESSAGE_PAGE_SIZE = 50;
const API_MESSAGE_BACKFILL_LIMIT = 500;
const MAILBOX_EMAIL_UNIQUE_CONSTRAINT = "mailbox_email_address_unique";
const MAILBOX_ALREADY_EXISTS = "A mailbox with this address already exists.";

const normalizeEmailAddress = (value: string) => value.trim().toLowerCase();

const parsePageCursor = (pageToken: string | undefined) => {
  if (!pageToken) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(pageToken, "base64url").toString("utf-8")
    );
    if (!(typeof parsed === "object" && parsed !== null)) {
      throw new TypeError("Invalid cursor shape.");
    }
    if (
      !("id" in parsed) ||
      !("sentAt" in parsed) ||
      typeof parsed.id !== "string" ||
      typeof parsed.sentAt !== "string"
    ) {
      throw new TypeError("Invalid cursor shape.");
    }
    const sentAt = new Date(parsed.sentAt);
    if (Number.isNaN(sentAt.getTime())) {
      throw new TypeError("Invalid cursor date.");
    }
    return { id: parsed.id, sentAt };
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "The message page token is invalid.",
    });
  }
};

const encodePageCursor = (record: { id: string; sentAt: Date }) =>
  Buffer.from(
    JSON.stringify({ id: record.id, sentAt: record.sentAt.toISOString() })
  ).toString("base64url");

type ApiMessageMailboxState = {
  canCreateMailbox: boolean;
  canManageMailbox: boolean;
  includedInMailbox: boolean;
  mailboxId: string | null;
};

const canManageOrganization = (role: string) =>
  role
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part === "admin" || part === "owner");

const getPostgresErrorField = (
  error: unknown,
  field: "code" | "constraint"
): string | undefined => {
  if (error === null || typeof error !== "object") {
    return undefined;
  }
  const value: unknown = Object.getOwnPropertyDescriptor(error, field)?.value;
  if (typeof value === "string") {
    return value;
  }
  const cause: unknown = Object.getOwnPropertyDescriptor(error, "cause")?.value;
  return getPostgresErrorField(cause, field);
};

const isMailboxEmailUniqueError = (error: unknown) =>
  getPostgresErrorField(error, "code") === "23505" &&
  [undefined, MAILBOX_EMAIL_UNIQUE_CONSTRAINT].includes(
    getPostgresErrorField(error, "constraint")
  );

const findMailboxByAddress = async (
  organizationId: string,
  emailAddress: string
) => {
  const [existingMailbox] = await db
    .select({ id: mailbox.id, provider: mailbox.provider })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.organizationId, organizationId),
        eq(mailbox.emailAddress, emailAddress)
      )
    )
    .limit(1);
  return existingMailbox ?? null;
};

const listApiSenderMailboxes = async (input: {
  organizationId: string;
  senderAddresses: string[];
}) =>
  await db
    .select({
      emailAddress: mailbox.emailAddress,
      id: mailbox.id,
      includeApiSentMessages: effectiveMailboxPreference(
        "includeApiSentMessages"
      ),
      provider: mailbox.provider,
    })
    .from(mailbox)
    .leftJoin(
      organizationMailboxPreferences,
      managedMailboxPreferenceDefaultsJoin
    )
    .where(
      and(
        eq(mailbox.organizationId, input.organizationId),
        inArray(mailbox.emailAddress, input.senderAddresses)
      )
    );

const toApiMessageMailboxState = (
  senderMailbox:
    | Awaited<ReturnType<typeof listApiSenderMailboxes>>[number]
    | undefined,
  canManageTeam: boolean
): ApiMessageMailboxState => ({
  canCreateMailbox: senderMailbox === undefined && canManageTeam,
  canManageMailbox: senderMailbox?.provider === "managed" && canManageTeam,
  includedInMailbox:
    senderMailbox?.provider === "managed"
      ? senderMailbox.includeApiSentMessages
      : false,
  mailboxId: senderMailbox?.provider === "managed" ? senderMailbox.id : null,
});

const getMessageMailboxState = async (input: {
  organizationId: string;
  senderAddress: string;
  userId: string;
}) => {
  const [[row], membership] = await Promise.all([
    listApiSenderMailboxes({
      organizationId: input.organizationId,
      senderAddresses: [input.senderAddress],
    }),
    assertUserOrganizationMember({
      organizationId: input.organizationId,
      resource: "mailbox",
      userId: input.userId,
    }),
  ]);
  return toApiMessageMailboxState(row, canManageOrganization(membership.role));
};

type ApiAttachmentSummary = {
  names: string[];
  inlineImages: NonNullable<MessageListItem["inlineImages"]>;
};

const getApiAttachmentSummaries = async (
  organizationId: string,
  messageIds: string[]
) => {
  const summaries = new Map<string, ApiAttachmentSummary>();
  if (messageIds.length === 0) {
    return summaries;
  }
  const attachments = await db
    .select({
      attachmentId: organizationApiMailAttachment.id,
      contentId: organizationApiMailAttachment.contentId,
      fileName: organizationApiMailAttachment.fileName,
      inline: organizationApiMailAttachment.inline,
      messageId: organizationApiMailAttachment.messageId,
      mimeType: organizationApiMailAttachment.mimeType,
      size: organizationApiMailAttachment.size,
    })
    .from(organizationApiMailAttachment)
    .where(
      and(
        eq(organizationApiMailAttachment.organizationId, organizationId),
        inArray(organizationApiMailAttachment.messageId, messageIds)
      )
    )
    .orderBy(
      asc(organizationApiMailAttachment.createdAt),
      asc(organizationApiMailAttachment.id)
    );
  for (const { messageId, contentId, inline, ...file } of attachments) {
    const summary = summaries.get(messageId) ?? { inlineImages: [], names: [] };
    if (inline && contentId) {
      summary.inlineImages.push({
        ...file,
        contentId: contentId.replaceAll(/^<|>$/gu, ""),
      });
    } else {
      summary.names.push(file.fileName);
    }
    summaries.set(messageId, summary);
  }
  return summaries;
};

const toMessageListItem = async (
  record: typeof organizationApiMailMessage.$inferSelect,
  options: {
    attachments?: ApiAttachmentSummary;
    includeApiSource?: boolean;
    mailboxState?: ApiMessageMailboxState | null;
    userId: string;
  }
): Promise<MessageListItem> => {
  let { mailboxState } = options;
  if (mailboxState === undefined && options.includeApiSource === true) {
    mailboxState = await getMessageMailboxState({
      organizationId: record.organizationId,
      senderAddress: record.senderAddress,
      userId: options.userId,
    });
  }

  let apiSource: MessageListItem["apiSource"];
  if (mailboxState !== null && mailboxState !== undefined) {
    apiSource = {
      canCreateMailbox: mailboxState.canCreateMailbox,
      canManageMailbox: mailboxState.canManageMailbox,
      includedInMailbox: mailboxState.includedInMailbox,
      organizationId: record.organizationId,
      senderAddress: record.senderAddress,
      senderMailboxId: mailboxState.mailboxId,
    };
  }

  return {
    apiSource,
    bcc: record.bcc ?? undefined,
    bodyHtml: record.bodyHtml ?? undefined,
    bodyText: record.bodyText ?? undefined,
    cc: record.cc ?? undefined,
    date: record.sentAt.toISOString(),
    from: record.from,
    id: record.id,
    inlineImages: record.rawObjectKey
      ? options.attachments?.inlineImages
      : undefined,
    internalDate: String(record.sentAt.getTime()),
    isUnread: false,
    labelIds: [MAILBOX_LABELS.sent],
    messageHeaderId: record.messageHeaderId ?? undefined,
    replyTo: record.replyTo ?? undefined,
    senderAvatarUrls: await getSenderAvatarUrls(record.from),
    snippet: record.snippet ?? undefined,
    subject: record.subject ?? undefined,
    threadAttachmentCount: options.attachments?.names.length ?? 0,
    threadAttachmentNames: options.attachments?.names ?? [],
    threadId: record.id,
    threadMessageCount: 1,
    to: record.to ?? undefined,
  };
};

const findApiMessage = async (input: {
  messageId: string;
  organizationId: string;
  userId: string;
}) => {
  await assertUserOrganizationMember({
    organizationId: input.organizationId,
    resource: "mailbox",
    userId: input.userId,
  });

  const [record] = await db
    .select()
    .from(organizationApiMailMessage)
    .where(
      and(
        eq(organizationApiMailMessage.id, input.messageId),
        eq(organizationApiMailMessage.organizationId, input.organizationId)
      )
    )
    .limit(1);
  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "API message not found." });
  }
  return record;
};

export const recordOrganizationApiMailMessage = async (input: {
  attachments?: {
    contentId?: string | null;
    fileName: string;
    inline: boolean;
    mimeType: string;
    partIndex?: number | null;
    size: number;
  }[];
  bcc?: string[];
  bodyHtml?: string;
  bodyText?: string;
  cc?: string[];
  headers?: SendHeader[];
  messageHeaderId?: string;
  metadata?: MailCorrelationMetadata;
  organizationId: string;
  providerMessageId: string;
  rawObject?: RawMailObjectReference | null;
  rawSizeBytes?: number | null;
  replyTo?: string[];
  sender: string;
  senderAddress?: string;
  sentAt?: Date;
  subject: string;
  to: string[];
}) =>
  await db.transaction(async (tx) => {
    const id = randomUUID();
    const sentAt = input.sentAt ?? new Date();
    const senderAddress = normalizeEmailAddress(
      input.senderAddress ?? extractMailAddress(input.sender)
    );
    const snippet =
      createMailSnippet({
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
      }) ?? null;
    const bccJoined = input.bcc?.join(", ");
    const ccJoined = input.cc?.join(", ");
    const replyToJoined = input.replyTo?.join(", ");
    const [inserted] = await tx
      .insert(organizationApiMailMessage)
      .values({
        bcc: bccJoined || null,
        bccNormalized: normalizeManagedSearchValue(bccJoined),
        bodyHtml: input.bodyHtml ?? null,
        bodyText: input.bodyText ?? null,
        cc: ccJoined || null,
        ccNormalized: normalizeManagedSearchValue(ccJoined),
        createdAt: sentAt,
        from: input.sender,
        fromNormalized: normalizeManagedSearchValue(input.sender),
        headers: input.headers ?? [],
        id,
        messageHeaderId: input.messageHeaderId ?? null,
        metadata: input.metadata ?? null,
        organizationId: input.organizationId,
        providerMessageId: input.providerMessageId,
        rawObjectBucket: input.rawObject?.bucket ?? null,
        rawObjectKey: input.rawObject?.key ?? null,
        rawObjectProvider: input.rawObject?.provider ?? null,
        rawSizeBytes: input.rawSizeBytes ?? null,
        replyTo: replyToJoined || null,
        searchText: createManagedMessageSearchText({
          bodyText: input.bodyText,
          snippet,
          subject: input.subject,
        }),
        senderAddress,
        sentAt,
        snippet,
        subject: input.subject || null,
        to: input.to.join(", "),
        toNormalized: normalizeManagedSearchValue(input.to.join(", ")),
        updatedAt: sentAt,
      })
      .onConflictDoNothing({
        target: [
          organizationApiMailMessage.organizationId,
          organizationApiMailMessage.providerMessageId,
        ],
      })
      .returning({ id: organizationApiMailMessage.id });

    const attachmentCount = input.attachments?.length ?? 0;
    if (inserted === undefined || attachmentCount === 0) {
      return inserted ?? null;
    }

    const attachments = input.attachments ?? [];
    await tx.insert(organizationApiMailAttachment).values(
      attachments.map((attachment) => ({
        contentId: attachment.contentId ?? null,
        createdAt: sentAt,
        fileName: attachment.fileName,
        id: randomUUID(),
        inline: attachment.inline,
        messageId: inserted.id,
        mimeType: attachment.mimeType,
        normalizedFileName: normalizeManagedSearchValue(attachment.fileName),
        organizationId: input.organizationId,
        partIndex: attachment.partIndex ?? null,
        size: attachment.size,
      }))
    );
    return inserted;
  });

export const listOrganizationApiMailMessages = async (input: {
  category: string;
  mailboxId: string;
  maxResults?: number;
  pageToken?: string;
  query?: string;
  userId: string;
}): Promise<ListMessagesPageResult> => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  const membership = await assertUserOrganizationMember({
    organizationId,
    resource: "mailbox",
    userId: input.userId,
  });
  if (input.category !== "sent") {
    return { messages: [], resultSizeEstimate: 0 };
  }

  const normalizedQuery = input.query?.trim();
  const limit = Math.min(input.maxResults ?? API_MESSAGE_PAGE_SIZE, 100);
  const cursor = parsePageCursor(input.pageToken);
  let cursorCondition: SQL | undefined;
  if (cursor !== null) {
    cursorCondition = or(
      lt(organizationApiMailMessage.sentAt, cursor.sentAt),
      and(
        eq(organizationApiMailMessage.sentAt, cursor.sentAt),
        lt(organizationApiMailMessage.id, cursor.id)
      )
    );
  }
  const loadPage = (filter?: SQL) => {
    const where = and(
      eq(organizationApiMailMessage.organizationId, organizationId),
      cursorCondition,
      filter
    );
    return db
      .select()
      .from(organizationApiMailMessage)
      .where(where)
      .orderBy(
        desc(organizationApiMailMessage.sentAt),
        desc(organizationApiMailMessage.id)
      )
      .limit(limit + 1);
  };
  // Keep indexed ID lookups separate from substring scans. A pasted ID selects that send.
  const exact =
    normalizedQuery && !/\s/u.test(normalizedQuery)
      ? await loadPage(
          or(
            eq(organizationApiMailMessage.id, normalizedQuery),
            eq(organizationApiMailMessage.providerMessageId, normalizedQuery),
            eq(organizationApiMailMessage.messageHeaderId, normalizedQuery)
          )
        )
      : [];
  let records = exact;
  if (!normalizedQuery) {
    records = await loadPage();
  } else if (exact.length === 0) {
    const pattern = `%${normalizeManagedSearchValue(normalizedQuery).replaceAll(/[\\%_]/gu, "\\$&")}%`;
    records = await loadPage(
      or(
        ilike(organizationApiMailMessage.searchText, pattern),
        ilike(organizationApiMailMessage.to, pattern),
        ilike(organizationApiMailMessage.cc, pattern),
        ilike(organizationApiMailMessage.bcc, pattern)
      )
    );
  }
  const hasNextPage = records.length > limit;
  const pageRecords = records.slice(0, limit);
  const attachmentSummaries = await getApiAttachmentSummaries(
    organizationId,
    pageRecords.map(({ id }) => id)
  );
  const mailboxRows =
    pageRecords.length === 0
      ? []
      : await listApiSenderMailboxes({
          organizationId,
          senderAddresses: [
            ...new Set(pageRecords.map((record) => record.senderAddress)),
          ],
        });
  const mailboxBySenderAddress = new Map(
    mailboxRows.map((row) => [row.emailAddress, row])
  );
  const canManageTeam = canManageOrganization(membership.role);

  const lastPageRecord = pageRecords.at(-1);
  let nextPageToken: string | undefined;
  if (hasNextPage && lastPageRecord !== undefined) {
    nextPageToken = encodePageCursor(lastPageRecord);
  }

  return {
    messages: await Promise.all(
      pageRecords.map(
        async (record) =>
          await toMessageListItem(record, {
            attachments: attachmentSummaries.get(record.id),
            includeApiSource: true,
            mailboxState: toApiMessageMailboxState(
              mailboxBySenderAddress.get(record.senderAddress),
              canManageTeam
            ),
            userId: input.userId,
          })
      )
    ),
    nextPageToken,
  };
};

const inferInlineImageType = async (file: File) => {
  const header = Buffer.from(await file.slice(0, 12).arrayBuffer()).toString(
    "hex"
  );
  if (header.startsWith("89504e470d0a1a0a")) {
    return "image/png";
  }
  if (header.startsWith("ffd8ff")) {
    return "image/jpeg";
  }
  if (header.startsWith("474946383761") || header.startsWith("474946383961")) {
    return "image/gif";
  }
  if (header.startsWith("52494646") && header.slice(16) === "57454250") {
    return "image/webp";
  }
  if (header.slice(8) === "6674797061766966") {
    return "image/avif";
  }
  return null;
};

export const getOrganizationApiInlineAttachments = async (input: {
  attachmentIds: string[];
  mailboxId: string;
  messageId: string;
  userId: string;
}) => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  const record = await findApiMessage({ ...input, organizationId });
  if (!record.rawObjectKey) {
    return [];
  }
  const attachments = await db
    .select()
    .from(organizationApiMailAttachment)
    .where(
      and(
        eq(organizationApiMailAttachment.organizationId, organizationId),
        eq(organizationApiMailAttachment.messageId, record.id),
        eq(organizationApiMailAttachment.inline, true),
        inArray(organizationApiMailAttachment.id, input.attachmentIds)
      )
    );
  const images = attachments.filter(
    (file) =>
      Boolean(file.contentId) &&
      (file.mimeType.startsWith("image/") ||
        file.mimeType === "application/octet-stream")
  );
  if (!images.length) {
    return [];
  }
  const files = await readStoredAttachments(
    input.userId,
    { ...record, s3Bucket: null, s3Key: null },
    images
  );
  const result = [];
  for (const attachment of files) {
    const { file } = attachment;
    if (file.type.startsWith("image/")) {
      result.push(attachment);
    } else {
      const type = await inferInlineImageType(file);
      if (type) {
        result.push({
          ...attachment,
          file: new File([file], file.name, { type }),
        });
      }
    }
  }
  return result;
};

export const getOrganizationApiMailThread = async (input: {
  mailboxId: string;
  threadId: string;
  userId: string;
}): Promise<ThreadMessagesResult> => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  const record = await findApiMessage({
    messageId: input.threadId,
    organizationId,
    userId: input.userId,
  });
  const attachments = await getApiAttachmentSummaries(organizationId, [
    record.id,
  ]);
  return {
    messages: [
      await toMessageListItem(record, {
        attachments: attachments.get(record.id),
        includeApiSource: true,
        userId: input.userId,
      }),
    ],
    snippet: record.snippet ?? undefined,
    subject: record.subject ?? undefined,
    threadId: record.id,
  };
};

export const getOrganizationApiMailInspector = async (input: {
  mailboxId: string;
  messageId: string;
  userId: string;
}): Promise<MessageInspectorResult> => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  const record = await findApiMessage({
    messageId: input.messageId,
    organizationId,
    userId: input.userId,
  });
  return {
    bcc: record.bcc ?? undefined,
    cc: record.cc ?? undefined,
    date: record.sentAt.toISOString(),
    from: record.from,
    headers: record.headers,
    id: record.id,
    messageHeaderId: record.messageHeaderId ?? undefined,
    rawText: record.bodyText ?? undefined,
    replyTo: record.replyTo ?? undefined,
    snippet: record.snippet ?? undefined,
    subject: record.subject ?? undefined,
    to: record.to ?? undefined,
  };
};

export const getOrganizationApiMailDelivery = async (input: {
  mailboxId: string;
  messageId: string;
  userId: string;
}) => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  const record = await findApiMessage({
    messageId: input.messageId,
    organizationId,
    userId: input.userId,
  });
  return await getOrganizationMailDelivery({
    organizationId,
    providerMessageId: record.providerMessageId,
    transactionalOnly: true,
  });
};

export const listOrganizationApiMailDeliveryStatuses = async (input: {
  mailboxId: string;
  messageIds: string[];
  userId: string;
}) => {
  if (input.messageIds.length === 0) {
    return {};
  }
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  await assertUserOrganizationMember({
    organizationId,
    resource: "mailbox",
    userId: input.userId,
  });

  const rows = await db
    .select({
      bcc: organizationApiMailMessage.bcc,
      cc: organizationApiMailMessage.cc,
      feedback: {
        recipient: organizationMailDeliveryRecipient.recipient,
        status: organizationMailDeliveryRecipient.status,
      },
      messageId: organizationApiMailMessage.id,
      to: organizationApiMailMessage.to,
    })
    .from(organizationApiMailMessage)
    .leftJoin(
      organizationMailDeliveryRecipient,
      and(
        eq(
          organizationMailDeliveryRecipient.providerMessageId,
          organizationApiMailMessage.providerMessageId
        ),
        eq(organizationMailDeliveryRecipient.organizationId, organizationId)
      )
    )
    .where(
      and(
        eq(organizationApiMailMessage.organizationId, organizationId),
        inArray(organizationApiMailMessage.id, input.messageIds)
      )
    );

  const statuses: Record<string, OrganizationMailDeliveryStatus[]> = {};
  for (const [id, group] of Map.groupBy(rows, (row) => row.messageId)) {
    const feedback = group.flatMap((row) => row.feedback ?? []);
    const queued = unobservedRecipients(
      transactionalRecipients(group[0]),
      feedback
    );
    statuses[id] = [
      ...feedback.map(({ status }) => status),
      ...queued.map(() => "queued" as const),
    ];
  }
  return statuses;
};

export const backfillApiMessagesForManagedMailbox = async (input: {
  mailboxId: string;
}) => {
  const [targetMailbox] = await db
    .select({
      emailAddress: mailbox.emailAddress,
      includeApiSentMessages: effectiveMailboxPreference(
        "includeApiSentMessages"
      ),
      organizationId: mailbox.organizationId,
    })
    .from(mailbox)
    .leftJoin(
      organizationMailboxPreferences,
      managedMailboxPreferenceDefaultsJoin
    )
    .where(
      and(eq(mailbox.id, input.mailboxId), eq(mailbox.provider, "managed"))
    )
    .limit(1);
  if (targetMailbox === undefined || targetMailbox.organizationId === null) {
    return;
  }
  if (!targetMailbox.includeApiSentMessages) {
    return;
  }

  const records = await db
    .select()
    .from(organizationApiMailMessage)
    .where(
      and(
        eq(
          organizationApiMailMessage.organizationId,
          targetMailbox.organizationId
        ),
        eq(organizationApiMailMessage.senderAddress, targetMailbox.emailAddress)
      )
    )
    .orderBy(asc(organizationApiMailMessage.sentAt))
    .limit(API_MESSAGE_BACKFILL_LIMIT);
  if (records.length === 0) {
    return;
  }

  const attachments = await db
    .select()
    .from(organizationApiMailAttachment)
    .where(
      and(
        eq(
          organizationApiMailAttachment.organizationId,
          targetMailbox.organizationId
        ),
        inArray(
          organizationApiMailAttachment.messageId,
          records.map((record) => record.id)
        )
      )
    );
  const attachmentsByMessageId = new Map<
    string,
    (typeof organizationApiMailAttachment.$inferSelect)[]
  >();
  for (const attachment of attachments) {
    const messageAttachments =
      attachmentsByMessageId.get(attachment.messageId) ?? [];
    messageAttachments.push(attachment);
    attachmentsByMessageId.set(attachment.messageId, messageAttachments);
  }

  for (const record of records) {
    const messageAttachments = attachmentsByMessageId.get(record.id) ?? [];
    await recordOutboundManagedMessageForSender({
      attachments: messageAttachments.map((attachment) => ({
        contentId: attachment.contentId,
        fileName: attachment.fileName,
        inline: attachment.inline,
        mimeType: attachment.mimeType,
        partIndex: attachment.partIndex,
        size: attachment.size,
      })),
      bcc: record.bcc ? [record.bcc] : [],
      bodyHtml: record.bodyHtml ?? undefined,
      bodyText: record.bodyText ?? undefined,
      cc: record.cc ? [record.cc] : [],
      headers: record.headers,
      mailboxId: input.mailboxId,
      messageHeaderId: record.messageHeaderId ?? undefined,
      organizationId: record.organizationId,
      providerMessageId: record.providerMessageId,
      rawObject:
        record.rawObjectBucket !== null &&
        record.rawObjectKey !== null &&
        record.rawObjectProvider !== null
          ? {
              bucket: record.rawObjectBucket,
              key: record.rawObjectKey,
              provider: record.rawObjectProvider,
            }
          : null,
      rawSizeBytes: record.rawSizeBytes,
      replyTo: record.replyTo ? [record.replyTo] : [],
      requireApiSentMessageInclusion: true,
      sender: record.from,
      senderAddress: record.senderAddress,
      sentAt: record.sentAt,
      subject: record.subject ?? "",
      to: record.to ? [record.to] : [],
    });
  }
};

const enableApiMessagesForExistingMailbox = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  try {
    await setManagedMailboxPreference({
      ...input,
      enabled: true,
      key: "includeApiSentMessages",
    });
  } catch (error) {
    if (
      error instanceof ORPCError &&
      (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")
    ) {
      throw new ORPCError("CONFLICT", { message: MAILBOX_ALREADY_EXISTS });
    }
    throw error;
  }
};

export const createManagedMailboxForApiMessage = async (input: {
  mailboxId: string;
  messageId: string;
  userId: string;
}) => {
  const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
  if (organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
  }
  await assertUserCanManageOrganizationSettings({
    organizationId,
    userId: input.userId,
  });
  const record = await findApiMessage({
    messageId: input.messageId,
    organizationId,
    userId: input.userId,
  });

  const existingMailbox = await findMailboxByAddress(
    organizationId,
    record.senderAddress
  );
  if (existingMailbox?.provider === "managed") {
    await enableApiMessagesForExistingMailbox({
      mailboxId: existingMailbox.id,
      userId: input.userId,
    });
    await backfillApiMessagesForManagedMailbox({
      mailboxId: existingMailbox.id,
    });
    return { mailboxId: existingMailbox.id };
  }
  if (existingMailbox !== null) {
    throw new ORPCError("CONFLICT", {
      message: MAILBOX_ALREADY_EXISTS,
    });
  }

  const created = await createManagedMailbox({
    displayName: record.senderAddress,
    emailAddress: record.senderAddress,
    includeApiSentMessages: true,
    organizationId,
    userId: input.userId,
  }).catch(async (error: unknown) => {
    if (!isMailboxEmailUniqueError(error)) {
      throw error;
    }

    const racedMailbox = await findMailboxByAddress(
      organizationId,
      record.senderAddress
    );
    if (racedMailbox?.provider !== "managed") {
      throw new ORPCError("CONFLICT", {
        message: MAILBOX_ALREADY_EXISTS,
      });
    }

    await enableApiMessagesForExistingMailbox({
      mailboxId: racedMailbox.id,
      userId: input.userId,
    });
    return { mailboxId: racedMailbox.id };
  });
  await backfillApiMessagesForManagedMailbox({
    mailboxId: created.mailboxId,
  });
  return created;
};

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedImapEntry,
  managedImapFolder,
  managedMailMessage,
} from "@quieter/database/schema";
import {
  composeSaveDraftInputSchema,
  QUIETER_DRAFT_HEADER_NAMES,
} from "@quieter/mail/compose/schema";
import { extractMessageIds } from "@quieter/mail/message-id";
import {
  parseRawMailMessage,
  parseRawMailSender,
} from "@quieter/mail/raw-message";
import { and, eq } from "drizzle-orm";

import { saveManagedDraft } from "../messages/drafts";
import {
  getRawMailObjectReference,
  readRawMailObject,
} from "../messages/raw-object";
import { findManagedReplyThread } from "../messages/reply-thread";
import type { ImapFolder, ImapMailboxActor } from "./folders";
import {
  assertImapFolderAccess,
  assertImapFolderCapacity,
  imapEntryMessageJoin,
  imapFolderCondition,
  maxImapMessageBytes,
  prepareImapMailbox,
} from "./folders";
import type { AuthorizeImapWrite } from "./mutations";

const draftHeaderNames = new Set(
  Object.values(QUIETER_DRAFT_HEADER_NAMES).map((header) =>
    header.toLowerCase()
  )
);
const maxImapHeaderBytes = 256 * 1024;

const findMimeHeaderBoundary = (bytes: Buffer) => {
  const lf = bytes.indexOf("\n\n");
  const crlf = bytes.indexOf("\n\r\n");
  const end = lf === -1 || (crlf !== -1 && crlf < lf) ? crlf : lf;
  if (end === -1) {
    return null;
  }
  return {
    bodyStart: end + (end === crlf ? 3 : 2),
    headerEnd: bytes[end - 1] === 13 ? end - 1 : end,
  };
};

const stripPrivateDraftHeaders = (raw: Uint8Array) => {
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const boundary = findMimeHeaderBoundary(bytes);
  const headerEnd = boundary?.headerEnd ?? bytes.length;
  if ((boundary?.bodyStart ?? headerEnd) > maxImapHeaderBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Draft headers exceed the IMAP limit.",
    });
  }
  const headers: string[] = [];
  let removed = false;
  let visible = true;
  for (const line of bytes
    .subarray(0, headerEnd)
    .toString("latin1")
    .split(/(?<=\n)/u)) {
    if (!/^[\t ]/u.test(line)) {
      visible = !draftHeaderNames.has(
        line.split(":", 1)[0].trim().toLowerCase()
      );
    }
    if (visible) {
      headers.push(line);
    } else {
      removed = true;
    }
  }
  if (!removed) {
    return bytes;
  }
  const visibleHeaders = headers.join("");
  return Buffer.concat([
    Buffer.from(
      boundary === null
        ? visibleHeaders
        : visibleHeaders.replace(/\r?\n$/u, ""),
      "latin1"
    ),
    bytes.subarray(headerEnd),
  ]);
};

const readLegacyMessageHeaders = async (
  mailboxId: string,
  messageId: string
) => {
  const [record] = await db
    .select({
      bcc: managedMailMessage.bcc,
      cc: managedMailMessage.cc,
      from: managedMailMessage.from,
      headers: managedMailMessage.headers,
      inReplyTo: managedMailMessage.inReplyTo,
      messageId: managedMailMessage.messageHeaderId,
      references: managedMailMessage.references,
      replyTo: managedMailMessage.replyTo,
      sentAt: managedMailMessage.sentAt,
      subject: managedMailMessage.subject,
      to: managedMailMessage.to,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, mailboxId),
        eq(managedMailMessage.id, messageId)
      )
    );
  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }
  const headers = record.headers.filter(
    ({ name, source }) => source !== "envelope" && /^[!-9;-~]+$/u.test(name)
  );
  const names = new Set(headers.map(({ name }) => name.toLowerCase()));
  const storedFields = {
    Bcc: record.bcc,
    Cc: record.cc,
    Date: record.sentAt.toUTCString(),
    From: record.from,
    "In-Reply-To": record.inReplyTo,
    "Message-ID": record.messageId,
    References: record.references,
    "Reply-To": record.replyTo,
    Subject: record.subject,
    To: record.to,
  };
  for (const [name, value] of Object.entries(storedFields)) {
    if (value !== null && !names.has(name.toLowerCase())) {
      headers.push({ name, value });
    }
  }
  const result = Buffer.from(
    `${headers
      .map(
        ({ name, value }) =>
          `${name}: ${value.replaceAll(/[\r\n]+[\t ]*/gu, " ")}\r\n`
      )
      .join("")}\r\n`
  );
  if (result.length > maxImapHeaderBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Message headers exceed the IMAP limit.",
    });
  }
  return result;
};

export const readImapMime = async (
  actor: ImapMailboxActor,
  input: { folder: ImapFolder; headerOnly?: boolean; uid: number }
) => {
  assertImapFolderAccess(actor, input.folder);
  const [record] = await db
    .select({
      id: managedMailMessage.id,
      rawObjectBucket: managedMailMessage.rawObjectBucket,
      rawObjectKey: managedMailMessage.rawObjectKey,
      rawObjectProvider: managedMailMessage.rawObjectProvider,
      rawSizeBytes: managedMailMessage.rawSizeBytes,
      s3Bucket: managedMailMessage.s3Bucket,
      s3Key: managedMailMessage.s3Key,
    })
    .from(managedImapEntry)
    .innerJoin(managedMailMessage, imapEntryMessageJoin)
    .where(imapFolderCondition(actor.mailboxId, input.folder, [input.uid]));
  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }
  if (getRawMailObjectReference(record) === null) {
    if (input.headerOnly === true) {
      const headers = await readLegacyMessageHeaders(
        actor.mailboxId,
        record.id
      );
      return input.folder === "Drafts"
        ? stripPrivateDraftHeaders(headers)
        : headers;
    }
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "The original MIME for this message is unavailable.",
    });
  }
  if (input.headerOnly === true) {
    const prefix = Buffer.from(
      await readRawMailObject(record, { prefixBytes: maxImapHeaderBytes })
    );
    const boundary = findMimeHeaderBoundary(prefix);
    if (boundary === null && prefix.length >= maxImapHeaderBytes) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "Message headers exceed the IMAP limit or are malformed.",
      });
    }
    const headers = prefix.subarray(0, boundary?.bodyStart ?? prefix.length);
    return input.folder === "Drafts"
      ? stripPrivateDraftHeaders(headers)
      : headers;
  }
  if ((record.rawSizeBytes ?? 0) > maxImapMessageBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Message exceeds the IMAP fetch limit.",
    });
  }
  const raw = await readRawMailObject(record, {
    maxBytes: maxImapMessageBytes,
  });
  return input.folder === "Drafts" ? stripPrivateDraftHeaders(raw) : raw;
};

export const appendImapDraft = async (
  actor: ImapMailboxActor & { emailAddress: string },
  input: {
    flags: string[];
    folder: ImapFolder;
    internalDate?: string;
    mime: Uint8Array;
  },
  authorizeWrite: AuthorizeImapWrite
) => {
  if (input.folder !== "Drafts") {
    throw new ORPCError("FORBIDDEN", {
      message: "Messages can only be appended to Drafts.",
    });
  }
  const flags = new Set(input.flags.map((flag) => flag.toLowerCase()));
  const supported = new Set([
    "\\answered",
    "\\deleted",
    "\\draft",
    "\\flagged",
    "\\seen",
  ]);
  if ([...flags].some((flag) => !supported.has(flag))) {
    throw new ORPCError("FORBIDDEN", {
      message: "This flag is not supported on drafts.",
    });
  }
  const { mime } = input;
  if (mime.length > maxImapMessageBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Draft exceeds the IMAP append limit.",
    });
  }
  const raw = stripPrivateDraftHeaders(mime);
  let message: Awaited<ReturnType<typeof parseRawMailMessage>>;
  try {
    message = await parseRawMailMessage(raw, {
      fallbackFrom: actor.emailAddress,
    });
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Draft contains invalid MIME.",
    });
  }

  const sender = parseRawMailSender(message.from);
  if (sender === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A draft must have one sender.",
    });
  }
  const assets = message.attachments.map((asset) => ({
    contentId: asset.contentId,
    id: crypto.randomUUID(),
    isInline: asset.inline && asset.contentId !== undefined,
    mimeType: asset.mimeType,
    name: asset.fileName,
    size: asset.size,
  }));
  const [messageHeaderId] = extractMessageIds(message.inReplyTo);
  const references = extractMessageIds(message.references);
  const referenceIds = [
    ...new Set([...(messageHeaderId ? [messageHeaderId] : []), ...references]),
  ];
  const localId = crypto.randomUUID();
  const parsed = composeSaveDraftInputSchema.safeParse({
    attachments: assets.filter(({ isInline }) => !isInline),
    bodyHtml: message.bodyHtml ?? "",
    bodyText: message.bodyText ?? "",
    inlineImages: assets.filter(({ isInline }) => isInline),
    localId,
    recipients: {
      bcc: message.bcc ?? "",
      cc: message.cc ?? "",
      to: message.to ?? "",
    },
    replyContext:
      referenceIds.length > 0
        ? { messageHeaderId, references, threadId: localId }
        : undefined,
    saveStatus: "saved",
    senderAddress: sender.address,
    senderName: sender.name,
    subject: message.subject ?? "",
    updatedAt: Date.now(),
  });
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Draft contains fields that cannot be saved.",
    });
  }
  if (parsed.data.replyContext) {
    const threadId = await findManagedReplyThread(db, {
      mailboxId: actor.mailboxId,
      referenceIds,
    });
    if (threadId !== null) {
      parsed.data.replyContext.threadId = threadId;
    }
  }
  await prepareImapMailbox(actor.mailboxId);
  const result: { assigned?: { uid: number; uidValidity: number } } = {};
  await saveManagedDraft({
    authorizeWrite,
    draft: parsed.data,
    importedMime: { bytes: raw, message },
    initialRead: flags.has("\\seen"),
    internalDate:
      input.internalDate === undefined
        ? undefined
        : new Date(input.internalDate),
    mailboxId: actor.mailboxId,
    onSaved: async (tx, messageId) => {
      await assertImapFolderCapacity(tx, actor.mailboxId, "Drafts");
      const [entry] = await tx
        .update(managedImapEntry)
        .set({
          answered: flags.has("\\answered"),
          deleted: flags.has("\\deleted"),
          flagged: flags.has("\\flagged"),
        })
        .where(
          and(
            eq(managedImapEntry.mailboxId, actor.mailboxId),
            eq(managedImapEntry.folder, "Drafts"),
            eq(managedImapEntry.messageId, messageId)
          )
        )
        .returning({ uid: managedImapEntry.uid });
      const [folder] = await tx
        .select({ uidValidity: managedImapFolder.uidValidity })
        .from(managedImapFolder)
        .where(
          and(
            eq(managedImapFolder.mailboxId, actor.mailboxId),
            eq(managedImapFolder.name, "Drafts")
          )
        );
      if (entry === undefined || folder === undefined) {
        throw new ORPCError("SERVICE_UNAVAILABLE", {
          message: "Draft UID allocation failed.",
        });
      }
      result.assigned = { uid: entry.uid, uidValidity: folder.uidValidity };
    },
    userId: actor.userId,
  });
  if (result.assigned === undefined) {
    throw new ORPCError("CONFLICT", {
      message: "The draft changed before it could be selected.",
    });
  }
  return result.assigned;
};

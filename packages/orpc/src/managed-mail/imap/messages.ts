import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedImapEntry,
  managedImapFolder,
  managedMailMessage,
} from "@quieter/database/schema";
import {
  composeDraftInputSchema,
  QUIETER_DRAFT_HEADER_NAMES,
} from "@quieter/mail/compose/schema";
import {
  parseRawMailAttachments,
  parseRawMailMessage,
  parseRawMailSender,
} from "@quieter/mail/raw-message";
import { and, eq } from "drizzle-orm";

import { saveManagedDraft } from "../messages/drafts";
import {
  getRawMailObjectReference,
  readRawMailObject,
} from "../messages/raw-object";
import type { ImapFolder, ImapMailboxActor } from "./folders";
import {
  assertImapFolderAccess,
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

const stripPrivateDraftHeaders = (raw: Uint8Array) => {
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const crlfEnd = bytes.indexOf("\r\n\r\n");
  const headerEnd = crlfEnd === -1 ? bytes.indexOf("\n\n") : crlfEnd;
  if (headerEnd === -1) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "Draft MIME is unavailable.",
    });
  }
  const lineBreak = crlfEnd === -1 ? "\n" : "\r\n";
  const headers: string[] = [];
  let visible = true;
  for (const line of bytes
    .subarray(0, headerEnd)
    .toString("latin1")
    .split(lineBreak)) {
    if (!/^[\t ]/u.test(line)) {
      visible = !draftHeaderNames.has(line.split(":", 1)[0].toLowerCase());
    }
    if (visible) {
      headers.push(line);
    }
  }
  return Buffer.concat([
    Buffer.from(headers.join(lineBreak), "latin1"),
    bytes.subarray(headerEnd),
  ]);
};

export const readImapMime = async (
  actor: ImapMailboxActor,
  input: { folder: ImapFolder; headerOnly?: boolean; uid: number }
) => {
  assertImapFolderAccess(actor, input.folder);
  const [record] = await db
    .select({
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
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "The original MIME for this message is unavailable.",
    });
  }
  if (input.headerOnly === true) {
    const prefix = Buffer.from(
      await readRawMailObject(record, { prefixBytes: 256 * 1024 })
    );
    const crlfEnd = prefix.indexOf("\r\n\r\n");
    const lfEnd = crlfEnd === -1 ? prefix.indexOf("\n\n") : -1;
    const length = crlfEnd === -1 ? lfEnd + 2 : crlfEnd + 4;
    if (length <= 1) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "Message headers exceed the IMAP limit or are malformed.",
      });
    }
    const headers = prefix.subarray(0, length);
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
  actor: ImapMailboxActor,
  input: {
    flags: string[];
    folder: ImapFolder;
    internalDate?: string;
    mimeBase64: string;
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
  const mime = Buffer.from(input.mimeBase64, "base64");
  if (mime.length > maxImapMessageBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Draft exceeds the IMAP append limit.",
    });
  }
  let message: Awaited<ReturnType<typeof parseRawMailMessage>>;
  let attachments: Awaited<ReturnType<typeof parseRawMailAttachments>>;
  try {
    [message, attachments] = await Promise.all([
      parseRawMailMessage(mime),
      parseRawMailAttachments(mime),
    ]);
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Draft contains invalid MIME or is missing a sender.",
    });
  }

  const sender = parseRawMailSender(message.from);
  const assets = attachments.map((asset) => ({
    contentId: asset.contentId,
    file: new File([new Uint8Array(asset.content)], asset.fileName, {
      type: asset.mimeType,
    }),
    id: crypto.randomUUID(),
    isInline: asset.inline && asset.contentId !== undefined,
    mimeType: asset.mimeType,
    name: asset.fileName,
    size: asset.content.byteLength,
  }));
  const parsed = composeDraftInputSchema.safeParse({
    attachments: assets.filter(({ isInline }) => !isInline),
    bodyHtml: message.bodyHtml ?? "",
    bodyText: message.bodyText ?? "",
    inlineImages: assets.filter(({ isInline }) => isInline),
    localId: crypto.randomUUID(),
    recipients: {
      bcc: message.bcc ?? "",
      cc: message.cc ?? "",
      to: message.to ?? "",
    },
    saveStatus: "saved",
    senderAddress: sender?.address,
    senderName: sender?.name,
    subject: message.subject ?? "",
    updatedAt: Date.now(),
  });
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Draft contains fields that cannot be saved.",
    });
  }
  await prepareImapMailbox(actor.mailboxId);
  const result: { assigned?: { uid: number; uidValidity: number } } = {};
  await saveManagedDraft({
    authorizeWrite,
    draft: parsed.data,
    initialRead: flags.has("\\seen"),
    internalDate:
      input.internalDate === undefined
        ? undefined
        : new Date(input.internalDate),
    mailboxId: actor.mailboxId,
    onSaved: async (tx, messageId) => {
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

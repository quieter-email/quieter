import { ORPCError } from "@orpc/server";
import { getStoredAccountPlan } from "@quieter/billing/entitlements";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import {
  mailbox,
  managedImapEntry,
  managedImapFolder,
  managedMailMessage,
  organization,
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
import { and, eq, inArray, sql } from "drizzle-orm";

import { saveManagedDraft } from "../messages/drafts";
import {
  getRawMailObjectReference,
  readMailObjectPayload,
  readRawMailObject,
} from "../messages/raw-object";
import { findManagedReplyThread } from "../messages/reply-thread";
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
const maxImapHeaderBytes = 256 * 1024;
const initialImapHeaderBytes = 8 * 1024;
export const maxImapHeaderBatch = 16;

const findMimeHeaderBoundary = (bytes: Buffer) => {
  if (bytes[0] === 10) {
    return { bodyStart: 1, separatorStart: 0 };
  }
  if (bytes[0] === 13 && bytes[1] === 10) {
    return { bodyStart: 2, separatorStart: 0 };
  }
  const lf = bytes.indexOf("\n\n");
  const crlf = bytes.indexOf("\n\r\n");
  const end = lf === -1 || (crlf !== -1 && crlf < lf) ? crlf : lf;
  if (end === -1) {
    return null;
  }
  return {
    bodyStart: end + (end === crlf ? 3 : 2),
    separatorStart: end + 1,
  };
};

const stripPrivateDraftHeaders = (raw: Uint8Array) => {
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const boundary = findMimeHeaderBoundary(
    bytes.subarray(0, maxImapHeaderBytes)
  );
  const headerEnd = boundary?.separatorStart ?? bytes.length;
  if ((boundary?.bodyStart ?? bytes.length) > maxImapHeaderBytes) {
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
  return Buffer.concat([
    Buffer.from(headers.join(""), "latin1"),
    bytes.subarray(headerEnd),
  ]);
};

const selectLegacyHeaderFields = async (
  mailboxId: string,
  messageIds: string[]
) =>
  await db
    .select({
      bcc: managedMailMessage.bcc,
      cc: managedMailMessage.cc,
      from: managedMailMessage.from,
      headers: managedMailMessage.headers,
      id: managedMailMessage.id,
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
        inArray(managedMailMessage.id, messageIds),
        sql`octet_length(concat_ws('', ${managedMailMessage.headers}::text,
          ${managedMailMessage.bcc}, ${managedMailMessage.cc},
          ${managedMailMessage.from}, ${managedMailMessage.inReplyTo},
          ${managedMailMessage.messageHeaderId}, ${managedMailMessage.references},
          ${managedMailMessage.replyTo}, ${managedMailMessage.subject},
          ${managedMailMessage.to})) <= ${4 * maxImapHeaderBytes}`
      )
    );

const encodeLegacyMailHeader = (
  record: Awaited<ReturnType<typeof selectLegacyHeaderFields>>[number]
) => {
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

const selectImapRawRecords = async (
  actor: ImapMailboxActor,
  input: { folder: ImapFolder; uids: number[] }
) =>
  await db
    .select({
      id: managedMailMessage.id,
      rawObjectBucket: managedMailMessage.rawObjectBucket,
      rawObjectKey: managedMailMessage.rawObjectKey,
      rawObjectProvider: managedMailMessage.rawObjectProvider,
      rawSizeBytes: managedMailMessage.rawSizeBytes,
      s3Bucket: managedMailMessage.s3Bucket,
      s3Key: managedMailMessage.s3Key,
      uid: managedImapEntry.uid,
    })
    .from(managedImapEntry)
    .innerJoin(managedMailMessage, imapEntryMessageJoin)
    .where(imapFolderCondition(actor.mailboxId, input.folder, input.uids));

/** The same daily allowance as Gmail. A full mailbox downloads over several days. */
const DAILY_IMAP_DOWNLOAD_KILOBYTES = 2_500_000;
/** Reading a message costs something even when little of it is delivered. */
const MINIMUM_IMAP_DOWNLOAD_BYTES = 16_000;

const countImapDownload = async (mailboxId: string, bytes: number) => {
  const cost = Math.max(1, Math.ceil(bytes / 1000));
  const [team] = await db
    .select({ id: organization.id, payer: organization.billingOwnerUserId })
    .from(mailbox)
    .innerJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  const plan = team?.payer ? await getStoredAccountPlan(team.payer) : "free";
  // A refused download counts nowhere. Otherwise an app that keeps retrying in
  // one mailbox would use up the allowance of every other mailbox on the bill.
  await db.transaction(async (transaction) => {
    for (const { days, key, limit, message } of [
      {
        days: 1,
        key: `imap:download:${mailboxId}`,
        limit: DAILY_IMAP_DOWNLOAD_KILOBYTES,
        message:
          "This mailbox reached its daily download limit for mail apps. Try again tomorrow.",
      },
      {
        // Shared by every mailbox on one bill.
        days: 30,
        key: `imap:download:bill:${team?.payer ?? team?.id ?? mailboxId}`,
        limit: PLAN_LIMITS[plan].imapDownloadBytes / 1000,
        message:
          "This account reached its 30-day download limit for mail apps. You can still read your mail in quieter.",
      },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
      const { allowed } = await consumeRateLimit(
        { cost, key, limit, windowMs: days * 86_400_000 },
        transaction
      );
      if (!allowed) {
        throw new ORPCError("TOO_MANY_REQUESTS", { message });
      }
    }
  });
};

export const readImapHeaders = async (
  actor: ImapMailboxActor,
  input: { folder: ImapFolder; uids: number[] }
) => {
  assertImapFolderAccess(actor, input.folder);
  const records = await selectImapRawRecords(actor, input);
  const recordsByUid = new Map(records.map((record) => [record.uid, record]));
  const selected = input.uids.map((uid) => {
    const record = recordsByUid.get(uid);
    if (record === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Message not found." });
    }
    return {
      ...record,
      object: getRawMailObjectReference(record),
    };
  });
  const legacyIds = selected
    .filter(({ object }) => object === null)
    .map(({ id }) => id);
  const legacyRecords =
    legacyIds.length === 0
      ? []
      : await selectLegacyHeaderFields(actor.mailboxId, legacyIds);
  const legacyHeaders = new Map(
    legacyRecords.map((record) => [record.id, record])
  );
  const messages: { header: string; size: number; uid: number }[] = [];
  for (let index = 0; index < selected.length; index += 4) {
    const batch = selected.slice(index, index + 4);
    const headers = await Promise.all(
      batch.map(async (record) => {
        const { object, uid } = record;
        if (object === null) {
          const fields = legacyHeaders.get(record.id);
          if (fields === undefined) {
            throw new ORPCError("PAYLOAD_TOO_LARGE", {
              message:
                "Message headers exceed the IMAP limit or no longer exist.",
            });
          }
          const raw = encodeLegacyMailHeader(fields);
          const header =
            input.folder === "Drafts" ? stripPrivateDraftHeaders(raw) : raw;
          // Without an original, the recoverable header is the size estimate.
          return {
            header: header.toString("base64"),
            size: header.length,
            uid,
          };
        }
        let payload = await readMailObjectPayload(object, {
          kind: "prefix",
          maxBytes: initialImapHeaderBytes,
        });
        let prefix = Buffer.from(
          payload.bytes.buffer,
          payload.bytes.byteOffset,
          payload.bytes.byteLength
        );
        let boundary = findMimeHeaderBoundary(prefix);
        if (
          boundary === null &&
          prefix.length === initialImapHeaderBytes &&
          (payload.totalBytes ?? Infinity) > prefix.length
        ) {
          payload = await readMailObjectPayload(object, {
            kind: "prefix",
            maxBytes: maxImapHeaderBytes,
          });
          prefix = Buffer.from(
            payload.bytes.buffer,
            payload.bytes.byteOffset,
            payload.bytes.byteLength
          );
          boundary = findMimeHeaderBoundary(prefix);
        }
        if (
          boundary === null &&
          prefix.length >= maxImapHeaderBytes &&
          (payload.totalBytes ?? Infinity) > prefix.length
        ) {
          throw new ORPCError("PAYLOAD_TOO_LARGE", {
            message: "Message headers exceed the IMAP limit or are malformed.",
          });
        }
        const rawHeader = prefix.subarray(
          0,
          boundary?.bodyStart ?? prefix.length
        );
        const header =
          input.folder === "Drafts"
            ? stripPrivateDraftHeaders(rawHeader)
            : rawHeader;
        const totalBytes = record.rawSizeBytes ?? payload.totalBytes;
        if (totalBytes === undefined || totalBytes < prefix.length) {
          throw new ORPCError("SERVICE_UNAVAILABLE", {
            message: "The size of the original message is unavailable.",
          });
        }
        return {
          header: header.toString("base64"),
          size: totalBytes - (rawHeader.length - header.length),
          uid,
        };
      })
    );
    messages.push(...headers);
  }
  await countImapDownload(
    actor.mailboxId,
    messages.reduce(
      (total, { header }) => total + Buffer.byteLength(header, "base64"),
      0
    )
  );
  return { messages };
};

export const readImapMime = async (
  actor: ImapMailboxActor,
  input: {
    /**
     * The most that the client will receive before anything is measured. Older
     * gateways do not send it, and only the read counts for them.
     */
    deliveredBytes?: number;
    folder: ImapFolder;
    /** Parts sent from a message that was already read. Only counts them. */
    measuredBytes?: number;
    uid: number;
  }
) => {
  assertImapFolderAccess(actor, input.folder);
  if (input.measuredBytes !== undefined) {
    await countImapDownload(
      actor.mailboxId,
      input.measuredBytes - MINIMUM_IMAP_DOWNLOAD_BYTES
    );
    return Buffer.alloc(0);
  }
  const [record] = await selectImapRawRecords(actor, {
    folder: input.folder,
    uids: [input.uid],
  });
  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }
  if (getRawMailObjectReference(record) === null) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "The original MIME for this message is unavailable.",
    });
  }
  if ((record.rawSizeBytes ?? 0) > maxImapMessageBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Message exceeds the IMAP fetch limit.",
    });
  }
  // Mail apps read large messages in small pieces and scan the structure of
  // many messages. Only what reaches them counts.
  const downloadBytes = Math.max(
    MINIMUM_IMAP_DOWNLOAD_BYTES,
    Math.min(record.rawSizeBytes ?? 0, input.deliveredBytes ?? 0)
  );
  await countImapDownload(actor.mailboxId, downloadBytes);
  const raw = await readRawMailObject(record, {
    kind: "bounded",
    maxBytes: maxImapMessageBytes,
  });
  if (record.rawSizeBytes === null) {
    // Old messages have no stored size, so the rest is only known now.
    await countImapDownload(
      actor.mailboxId,
      Math.min(raw.byteLength, input.deliveredBytes ?? 0) - downloadBytes
    );
  }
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

  if (
    message.messageHeaderId &&
    Buffer.byteLength(message.messageHeaderId) > 998
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "The draft's Message-ID is too long.",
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
  const [directParentId] = extractMessageIds(message.inReplyTo);
  const references = extractMessageIds(message.references);
  const referenceIds = [
    ...new Set([...(directParentId ? [directParentId] : []), ...references]),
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
        ? { messageHeaderId: directParentId, references, threadId: localId }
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
      directParentId,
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

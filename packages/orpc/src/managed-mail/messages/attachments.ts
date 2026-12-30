import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedMailAttachment,
  managedMailMessage,
} from "@quieter/database/schema";
import { parseRawMailAttachments } from "@quieter/mail/raw-message";
import { and, eq, inArray } from "drizzle-orm";

import { assertRateLimit } from "../../abuse-protection";
import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { readRawMailObject } from "./raw-object";
import { managedAllMailCondition } from "./visibility";

type AttachmentRequest = {
  limits?: { maxAttachmentBytes: number; maxRawBytes: number };
  mailboxId: string;
  messageId: string;
  scope?: "all_mail";
  userId: string;
};

/** Every read loads the whole message, however small the file is. */
export const readStoredAttachments = async (
  reader: string,
  message: Parameters<typeof readRawMailObject>[0],
  attachments: Pick<
    typeof managedMailAttachment.$inferSelect,
    | "partIndex"
    | "fileName"
    | "mimeType"
    | "size"
    | "contentId"
    | "inline"
    | "id"
  >[],
  limits?: AttachmentRequest["limits"]
) => {
  await assertRateLimit({
    key: `managed-attachment:${reader}`,
    limit: 20_000,
    message: "Many attachments were opened today. Try again tomorrow.",
    windowMs: 86_400_000,
  });
  const parts = await parseRawMailAttachments(
    await readRawMailObject(
      message,
      limits ? { kind: "bounded", maxBytes: limits.maxRawBytes } : undefined
    )
  );
  return attachments.flatMap((attachment) => {
    const matches = parts.filter(
      (part, index) =>
        (attachment.partIndex === null || attachment.partIndex === index) &&
        part.fileName === attachment.fileName &&
        part.mimeType === attachment.mimeType &&
        part.content.byteLength === attachment.size &&
        (part.contentId ?? null) ===
          (attachment.contentId?.replaceAll(/^<|>$/gu, "") ?? null) &&
        part.inline === attachment.inline
    );
    const [part] = matches;
    return matches.length !== 1 || part === undefined
      ? []
      : [
          {
            attachmentId: attachment.id,
            file: new File([new Uint8Array(part.content)], part.fileName, {
              type: part.mimeType,
            }),
            size: part.content.byteLength,
          },
        ];
  });
};

export const getManagedMessageAttachments = async (
  input: AttachmentRequest &
    ({ attachmentId: string } | { attachmentIds: string[] })
) => {
  const { mailboxId, messageId, limits } = input;
  await getAuthorizedManagedMailbox(input);
  const attachmentIds =
    "attachmentId" in input ? [input.attachmentId] : input.attachmentIds;

  const records = await db
    .select({
      attachment: managedMailAttachment,
      message: {
        rawObjectBucket: managedMailMessage.rawObjectBucket,
        rawObjectKey: managedMailMessage.rawObjectKey,
        rawObjectProvider: managedMailMessage.rawObjectProvider,
        rawSizeBytes: managedMailMessage.rawSizeBytes,
        s3Bucket: managedMailMessage.s3Bucket,
        s3Key: managedMailMessage.s3Key,
      },
    })
    .from(managedMailAttachment)
    .innerJoin(
      managedMailMessage,
      and(
        eq(managedMailAttachment.messageId, managedMailMessage.id),
        eq(managedMailAttachment.mailboxId, managedMailMessage.mailboxId)
      )
    )
    .where(
      and(
        inArray(managedMailAttachment.id, attachmentIds),
        eq(managedMailAttachment.messageId, messageId),
        eq(managedMailAttachment.mailboxId, mailboxId),
        input.scope === "all_mail" ? managedAllMailCondition : undefined
      )
    )
    .limit(attachmentIds.length);
  const [first] = records;
  if (first === undefined) {
    return [];
  }
  if (
    limits &&
    ((first.message.rawSizeBytes ?? 0) > limits.maxRawBytes ||
      records.some(
        ({ attachment }) => attachment.size > limits.maxAttachmentBytes
      ))
  ) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message:
        "This attachment or its original message exceeds the download limit.",
    });
  }
  return await readStoredAttachments(
    // An agent inbox must not use up what its owner can open.
    input.scope === "all_mail" ? mailboxId : input.userId,
    first.message,
    records.map(({ attachment }) => attachment),
    limits
  );
};

export const getManagedMessageAttachment = async (
  input: AttachmentRequest & { attachmentId: string }
) => {
  const [attachment] = await getManagedMessageAttachments(input);
  if (attachment === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Attachment not found." });
  }
  return attachment;
};

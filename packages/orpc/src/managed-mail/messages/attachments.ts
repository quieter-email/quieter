import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedMailAttachment,
  managedMailMessage,
} from "@quieter/database/schema";
import { parseRawMailAttachments } from "@quieter/mail/raw-message";
import { and, eq, inArray } from "drizzle-orm";

import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { readRawMailObject } from "./raw-object";

export const readStoredAttachments = async (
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
  >[]
) => {
  const parts = await parseRawMailAttachments(await readRawMailObject(message));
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
  input: {
    mailboxId: string;
    messageId: string;
    userId: string;
  } & ({ attachmentId: string } | { attachmentIds: string[] })
) => {
  const { mailboxId, messageId } = input;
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
        eq(managedMailAttachment.mailboxId, mailboxId)
      )
    )
    .limit(attachmentIds.length);
  const [first] = records;
  if (first === undefined) {
    return [];
  }
  return await readStoredAttachments(
    first.message,
    records.map(({ attachment }) => attachment)
  );
};

export const getManagedMessageAttachment = async (input: {
  attachmentId: string;
  mailboxId: string;
  messageId: string;
  userId: string;
}) => {
  const [attachment] = await getManagedMessageAttachments(input);
  if (attachment === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Attachment not found." });
  }
  return attachment;
};

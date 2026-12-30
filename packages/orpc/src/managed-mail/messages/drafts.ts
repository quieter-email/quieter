import { createHash } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { assertHostedStorageRoom } from "@quieter/billing/plan-capacity";
import type { DatabaseTransaction } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import { mailboxPersonalContextOwner } from "@quieter/database/mailbox-ownership";
import {
  mailbox,
  managedMailAttachment,
  managedMailMessage,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import { createRenderedMailBodyText } from "@quieter/mail/capture";
import {
  composeHtmlHasVisibleContent,
  textToComposeBodyHtml,
} from "@quieter/mail/compose/body-html";
import { buildMimeMessage } from "@quieter/mail/compose/mime";
import type { composeSaveDraftInputSchema } from "@quieter/mail/compose/schema";
import { resolveMailSender } from "@quieter/mail/compose/sender";
import {
  parseRawMailAttachments,
  parseRawMailMessage,
} from "@quieter/mail/raw-message";
import type { ParsedRawMailMessage } from "@quieter/mail/raw-message";
import { reportError } from "@quieter/observability";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";

import { assertRateLimit } from "../../abuse-protection";
import { withMailComposeLock } from "../../mail/compose-lock";
import { publishMailboxChange } from "../../mailbox-changes";
import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { resolveComposeSenderAddress } from "../../mailbox/sender";
import { hashRequest } from "../../request-hash";
import { assertComposeNotScheduled } from "../../scheduled-send/reservation";
import { appendManagedMailboxContentChange } from "../changes";
import {
  createManagedMessageSearchText,
  normalizeManagedSearchValue,
} from "../search/normalization";
import {
  deleteRawMailObject,
  getRawMailObjectReference,
  readRawMailObject,
} from "./raw-object";
import { storeRawMailObject } from "./raw-object-lifecycle";

type ComposeDraftInput = z.infer<typeof composeSaveDraftInputSchema>;

const hashManagedDraftContent = async (
  raw: Uint8Array,
  recipients: ComposeDraftInput["recipients"]
) => {
  const message = await parseRawMailMessage(raw);
  const attachments = await parseRawMailAttachments(raw);
  const bodyText = message.bodyText ?? "";
  const bodyHtml =
    !composeHtmlHasVisibleContent(message.bodyHtml ?? "") && bodyText !== ""
      ? textToComposeBodyHtml(bodyText)
      : message.bodyHtml;
  return hashRequest({
    attachments: attachments.map((attachment) => ({
      contentId: attachment.contentId,
      fileName: attachment.fileName,
      hash: createHash("sha256").update(attachment.content).digest("hex"),
      inline: attachment.inline,
      mimeType: attachment.mimeType,
    })),
    bodyHtml,
    bodyText: message.bodyText,
    from: message.from,
    headers: message.headers.filter(
      (header) =>
        ![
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
        ].includes(header.name.toLowerCase())
    ),
    inReplyTo: message.inReplyTo,
    recipients,
    references: message.references,
    subject: message.subject,
  });
};

const toSavedManagedDraft = (
  draft: ComposeDraftInput,
  saved: {
    baseRevision: string;
    bodyHtml: string;
    bodyText: string;
    draftId: string;
    messageId: string;
  },
  assets: Pick<
    typeof managedMailAttachment.$inferSelect,
    "id" | "inline" | "contentId"
  >[]
) => ({
  attachments: draft.attachments.map((asset, index) => ({
    gmailAttachmentId: assets.filter((attachment) => !attachment.inline)[index]
      ?.id,
    id: asset.id,
    isInline: false as const,
    mimeType: asset.mimeType,
    name: asset.name,
    size: asset.size,
    sourceMessageId: saved.messageId,
  })),
  ...saved,
  draftAnchor: draft.draftAnchor ?? null,
  inlineImages: draft.inlineImages.map((asset) => ({
    contentId: asset.contentId,
    gmailAttachmentId: assets.find(
      (attachment) =>
        attachment.inline && attachment.contentId === asset.contentId
    )?.id,
    id: asset.id,
    isInline: true as const,
    mimeType: asset.mimeType,
    name: asset.name,
    size: asset.size,
    sourceMessageId: saved.messageId,
  })),
  recipients: draft.recipients,
  replyContext: draft.replyContext ?? null,
  senderAddress: draft.senderAddress,
  senderName: draft.senderName,
  subject: draft.subject,
});

const assertPrivateDraftContext = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; privateContext?: boolean; userId: string }
) => {
  if (input.privateContext !== true) {
    return;
  }
  await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId))
    .for("no key update");
  const [record] = await tx
    .select({ ownerId: mailboxPersonalContextOwner })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId));
  if (record?.ownerId !== input.userId) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Personal context cannot be saved into a draft visible to other inbox members. Review this prompt again.",
    });
  }
};

/** Text drafts can be saved without storage room. Larger ones carry attachments. */
export const FREE_DRAFT_BYTES = 250_000;
const DAILY_NEW_DRAFT_LIMIT = 1000;
const DAILY_NEW_DRAFT_LIMIT_WITHOUT_ROOM = 100;
/** Every save stores the message again for a day, so large ones count more. */
const DAILY_DRAFT_SAVE_MEGABYTES = 50_000;
const MINIMUM_DRAFT_SAVE_MEGABYTES = 5;

export const saveManagedDraft = async (input: {
  authorizeWrite?: (tx: DatabaseTransaction) => Promise<unknown>;
  draft: ComposeDraftInput;
  importedMime?: { bytes: Uint8Array; message: ParsedRawMailMessage };
  initialRead?: boolean;
  internalDate?: Date;
  /** A cancelled send comes back. Its content was already stored. */
  isRestoredSend?: boolean;
  onSaved?: (tx: DatabaseTransaction, messageId: string) => Promise<void>;
  privateContext?: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["responder", "manager"],
    userId: input.userId,
  });
  const { mailboxId } = input;
  const senderAddress = await resolveComposeSenderAddress({
    mailbox: selectedMailbox,
    mode: "draft",
    senderAddress: input.draft.senderAddress,
  });
  const replyTo = senderAddress.startsWith("*@") ? undefined : senderAddress;
  const draft = {
    ...input.draft,
    senderAddress: input.draft.senderAddress?.trim() ? replyTo : undefined,
  };
  const [attemptedSend] = await db
    .select({ id: organizationMailSendIdempotency.id })
    .from(organizationMailSendIdempotency)
    .where(
      and(
        eq(
          organizationMailSendIdempotency.organizationId,
          selectedMailbox.organizationId ?? ""
        ),
        eq(
          organizationMailSendIdempotency.idempotencyKey,
          `compose:${mailboxId}:${draft.sendOperationId ?? draft.localId}`
        ),
        inArray(organizationMailSendIdempotency.status, [
          "submitting",
          "unknown",
          "accepted",
          "completed",
        ])
      )
    )
    .limit(1);
  if (attemptedSend !== undefined) {
    throw new ORPCError("CONFLICT", {
      data: { deliveryUncertain: true },
      message:
        "This draft already has a send attempt. Check Sent before changing it.",
    });
  }
  const draftId = (draft.draftId?.trim() ?? "") || `draft:${draft.localId}`;
  const [existing] = await db
    .select()
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, mailboxId),
        eq(managedMailMessage.providerMessageId, draftId),
        eq(managedMailMessage.mailboxState, "draft")
      )
    )
    .limit(1);
  if ((draft.draftId ?? "") !== "" && existing === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "This draft is no longer available.",
    });
  }
  if (existing !== undefined) {
    const [pendingSend] = await db
      .select({ id: organizationMailSendIdempotency.id })
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(
            organizationMailSendIdempotency.organizationId,
            selectedMailbox.organizationId ?? ""
          ),
          sql`${organizationMailSendIdempotency.snapshot}->>'draftId' = ${existing.id}`,
          sql`${organizationMailSendIdempotency.snapshot}->>'draftUpdatedAt' = ${existing.updatedAt.toISOString()}`,
          inArray(organizationMailSendIdempotency.status, [
            "submitting",
            "unknown",
            "accepted",
            "completed",
          ])
        )
      )
      .limit(1);
    if (pendingSend !== undefined) {
      throw new ORPCError("CONFLICT", {
        data: { deliveryUncertain: true },
        message:
          "This draft already has a send attempt. Check Sent before changing it.",
      });
    }
  }
  const messageId = existing?.id ?? crypto.randomUUID();
  const threadId =
    [
      draft.replyContext?.threadId,
      draft.draftAnchor?.sourceThreadId,
      existing?.threadId,
    ]
      .find((value) => value !== undefined && value.trim() !== "")
      ?.trim() ?? messageId;
  const now = new Date(
    Math.max(Date.now(), (existing?.updatedAt.getTime() ?? 0) + 1)
  );
  const raw =
    input.importedMime?.bytes ??
    new TextEncoder().encode(
      await buildMimeMessage(draft, {
        from: resolveMailSender(
          selectedMailbox,
          draft.senderName,
          senderAddress
        ),
        includeQuieterDraftHeaders: true,
        replyTo,
        sentAt: now,
      })
    );
  if (
    selectedMailbox.organizationId !== null &&
    input.isRestoredSend !== true &&
    (existing === undefined ||
      (raw.byteLength > FREE_DRAFT_BYTES &&
        raw.byteLength > (existing.rawSizeBytes ?? 0)))
  ) {
    try {
      await assertHostedStorageRoom(selectedMailbox.organizationId);
    } catch (error) {
      if (!(error instanceof ORPCError) || raw.byteLength > FREE_DRAFT_BYTES) {
        throw error;
      }
      await assertRateLimit({
        key: `managed-draft-without-room:${input.userId}`,
        limit: DAILY_NEW_DRAFT_LIMIT_WITHOUT_ROOM,
        message: error.message,
        windowMs: 86_400_000,
      });
    }
  }
  if (
    existing !== undefined &&
    draft.baseRevision !== existing.updatedAt.toISOString()
  ) {
    if (
      !draft.draftId &&
      draft.baseRevision === undefined &&
      threadId === existing.threadId
    ) {
      const requestedHash = await hashManagedDraftContent(
        raw,
        draft.recipients
      );
      const storedHash = await hashManagedDraftContent(
        await readRawMailObject(existing),
        {
          bcc: existing.bcc ?? "",
          cc: existing.cc ?? "",
          to: existing.to ?? "",
        }
      );
      if (requestedHash === storedHash) {
        return await db.transaction(async (tx) => {
          await input.authorizeWrite?.(tx);
          const [unchanged] = await tx
            .select({ id: managedMailMessage.id })
            .from(managedMailMessage)
            .where(
              and(
                eq(managedMailMessage.id, existing.id),
                eq(managedMailMessage.mailboxId, mailboxId),
                eq(managedMailMessage.mailboxState, "draft"),
                eq(managedMailMessage.updatedAt, existing.updatedAt)
              )
            )
            .for("update");
          if (unchanged !== undefined) {
            await assertPrivateDraftContext(tx, input);
            const assets = await tx
              .select()
              .from(managedMailAttachment)
              .where(
                and(
                  eq(managedMailAttachment.mailboxId, mailboxId),
                  eq(managedMailAttachment.messageId, existing.id)
                )
              )
              .orderBy(asc(managedMailAttachment.partIndex));
            return toSavedManagedDraft(
              draft,
              {
                baseRevision: existing.updatedAt.toISOString(),
                bodyHtml: existing.bodyHtml ?? draft.bodyHtml,
                bodyText: existing.bodyText ?? draft.bodyText,
                draftId,
                messageId: existing.id,
              },
              assets
            );
          }
          throw new ORPCError("CONFLICT", {
            data: { draftConflict: true },
            message:
              "This draft changed elsewhere. Reopen it before saving again.",
          });
        });
      }
    }
    throw new ORPCError("CONFLICT", {
      data: { draftConflict: true },
      message: "This draft changed elsewhere. Reopen it before saving again.",
    });
  }
  if (input.isRestoredSend !== true) {
    const isNew = existing === undefined;
    await assertRateLimit({
      cost: isNew
        ? 1
        : Math.max(
            MINIMUM_DRAFT_SAVE_MEGABYTES,
            Math.ceil(raw.byteLength / 1_000_000)
          ),
      key: `${isNew ? "managed-draft" : "managed-draft-save"}:${input.userId}`,
      limit: isNew ? DAILY_NEW_DRAFT_LIMIT : DAILY_DRAFT_SAVE_MEGABYTES,
      message: isNew
        ? "You created many drafts today. Try again tomorrow."
        : "You saved drafts many times today. Try again tomorrow.",
      windowMs: 86_400_000,
    });
  }
  const parsed =
    input.importedMime?.message ?? (await parseRawMailMessage(raw));
  const object = await storeRawMailObject(raw);
  const savedAttachments = parsed.attachments.map((attachment, partIndex) => ({
    ...attachment,
    contentId: attachment.contentId ?? null,
    createdAt: now,
    id: crypto.randomUUID(),
    mailboxId,
    messageId,
    normalizedFileName: normalizeManagedSearchValue(attachment.fileName),
    partIndex,
  }));
  const renderedBodyText = parsed.bodyHtml
    ? createRenderedMailBodyText(parsed.bodyHtml)
    : "";
  const importedDate = input.importedMime?.message.date;
  const importedYear = importedDate?.getUTCFullYear() ?? 0;
  const values = {
    bcc: draft.recipients.bcc || null,
    bccNormalized: normalizeManagedSearchValue(draft.recipients.bcc),
    bodyHtml: parsed.bodyHtml || null,
    bodyText: parsed.bodyText || null,
    cc: draft.recipients.cc || null,
    ccNormalized: normalizeManagedSearchValue(draft.recipients.cc),
    from: parsed.from,
    fromNormalized: normalizeManagedSearchValue(parsed.from),
    headers: parsed.headers,
    inReplyTo: draft.replyContext?.messageHeaderId ?? null,
    mailboxState: "draft" as const,
    rawObjectBucket: object.bucket,
    rawObjectKey: object.key,
    rawObjectProvider: object.provider,
    rawSizeBytes: raw.byteLength,
    references: (draft.replyContext?.references.join(" ") ?? "") || null,
    renderedBodyText,
    replyTo: (input.importedMime ? parsed.replyTo : replyTo) ?? null,
    searchText: createManagedMessageSearchText({
      bodyText: parsed.bodyText,
      renderedBodyText,
      snippet: parsed.snippet,
      subject: draft.subject,
    }),
    sentAt:
      importedDate !== undefined && importedYear >= 1 && importedYear <= 9999
        ? importedDate
        : now,
    snippet: parsed.snippet ?? null,
    subject: draft.subject || null,
    threadId,
    to: draft.recipients.to || null,
    toNormalized: normalizeManagedSearchValue(draft.recipients.to),
    updatedAt: now,
  };
  const committed = await db.transaction(async (tx) => {
    await input.authorizeWrite?.(tx);
    if (existing === undefined) {
      await tx.insert(managedMailMessage).values({
        ...values,
        createdAt: input.internalDate ?? now,
        direction: "outbound",
        id: messageId,
        isRead: input.initialRead ?? true,
        mailboxId,
        messageHeaderId: input.importedMime?.message.messageHeaderId ?? null,
        providerMessageId: draftId,
      });
    } else {
      const updated = await tx
        .update(managedMailMessage)
        .set(values)
        .where(
          and(
            eq(managedMailMessage.id, existing.id),
            eq(managedMailMessage.mailboxId, mailboxId),
            eq(managedMailMessage.mailboxState, "draft"),
            eq(managedMailMessage.updatedAt, existing.updatedAt)
          )
        )
        .returning({ id: managedMailMessage.id });
      if (updated.length === 0) {
        throw new ORPCError("CONFLICT", {
          data: { draftConflict: true },
          message:
            "This draft changed elsewhere. Reopen it before saving again.",
        });
      }
    }
    await assertPrivateDraftContext(tx, input);
    await tx
      .delete(managedMailAttachment)
      .where(
        and(
          eq(managedMailAttachment.messageId, messageId),
          eq(managedMailAttachment.mailboxId, mailboxId)
        )
      );
    if (savedAttachments.length > 0) {
      await tx.insert(managedMailAttachment).values(savedAttachments);
    }
    await input.onSaved?.(tx, messageId);
    const affectedThreadIds = new Set([
      threadId,
      existing?.threadId ?? threadId,
    ]);
    return await appendManagedMailboxContentChange(tx, {
      changes:
        existing === undefined
          ? [{ kind: "message.added", messageId, threadId }]
          : [...affectedThreadIds].map((affectedThreadId) => ({
              kind: "capture.changed",
              threadId: affectedThreadId,
            })),
      mailboxId,
      updatedAt: now,
    });
  });
  await publishMailboxChange(committed);
  const previousObject =
    existing === undefined ? null : getRawMailObjectReference(existing);
  if (previousObject) {
    try {
      await deleteRawMailObject(previousObject);
    } catch (error) {
      reportError(error, {
        operation: "managed-mail:delete-replaced-draft-object",
      });
    }
  }
  return toSavedManagedDraft(
    draft,
    {
      baseRevision: now.toISOString(),
      bodyHtml: parsed.bodyHtml ?? draft.bodyHtml,
      bodyText: parsed.bodyText ?? draft.bodyText,
      draftId,
      messageId,
    },
    savedAttachments
  );
};

type DeleteManagedDraftInput = {
  authorizeWrite?: (tx: DatabaseTransaction) => Promise<unknown>;
  baseRevision?: string;
  canDelete?: (tx: DatabaseTransaction, messageId: string) => Promise<boolean>;
  draftId: string;
  mailboxId: string;
  requireExisting?: boolean;
  userId: string;
};

export const deleteManagedDraft = async (input: DeleteManagedDraftInput) => {
  const selectedMailbox = await getAuthorizedManagedMailbox({
    ...input,
    requiredRoles: ["responder", "manager"],
  });
  const {
    committed: change,
    deleted,
    skipped,
  } = await db.transaction(async (tx) => {
    await input.authorizeWrite?.(tx);
    const [existing] = await tx
      .select({
        id: managedMailMessage.id,
        updatedAt: managedMailMessage.updatedAt,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          eq(managedMailMessage.providerMessageId, input.draftId),
          eq(managedMailMessage.mailboxState, "draft")
        )
      )
      .limit(1)
      .for("update");
    if (existing === undefined) {
      if (input.requireExisting === true) {
        throw new ORPCError("CONFLICT", {
          data: { draftConflict: true },
          message:
            "The original draft is no longer available. Check Sent before trying again.",
        });
      }
      return { committed: null, deleted: undefined, skipped: false };
    }
    if (
      input.canDelete !== undefined &&
      !(await input.canDelete(tx, existing.id))
    ) {
      return { committed: null, deleted: undefined, skipped: true };
    }
    if (input.baseRevision !== existing.updatedAt.toISOString()) {
      throw new ORPCError("CONFLICT", {
        data: { draftConflict: true },
        message:
          "This draft changed elsewhere. Reopen it before deleting again.",
      });
    }
    const [pendingSend] = await tx
      .select({ id: organizationMailSendIdempotency.id })
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(
            organizationMailSendIdempotency.organizationId,
            selectedMailbox.organizationId ?? ""
          ),
          sql`${organizationMailSendIdempotency.snapshot}->>'draftId' = ${existing.id}`,
          sql`${organizationMailSendIdempotency.snapshot}->>'draftUpdatedAt' = ${existing.updatedAt.toISOString()}`,
          inArray(organizationMailSendIdempotency.status, [
            "submitting",
            "unknown",
          ])
        )
      )
      .limit(1);
    if (pendingSend !== undefined) {
      throw new ORPCError("CONFLICT", {
        data: { deliveryUncertain: true },
        message:
          "The delivery result is still being confirmed. Check Sent before deleting this draft.",
      });
    }
    const records = await tx
      .delete(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          eq(managedMailMessage.id, existing.id),
          eq(managedMailMessage.mailboxState, "draft")
        )
      )
      .returning();
    const committed =
      records.length > 0
        ? await appendManagedMailboxContentChange(tx, {
            changes: records.map(({ id, threadId }) => ({
              kind: "message.deleted",
              messageId: id,
              threadId,
            })),
            mailboxId: input.mailboxId,
          })
        : null;
    return { committed, deleted: records[0], skipped: false };
  });
  await publishMailboxChange(change);
  if (deleted !== undefined) {
    const object = getRawMailObjectReference(deleted);
    if (object) {
      try {
        await deleteRawMailObject(object);
      } catch (error) {
        reportError(error, { operation: "managed-mail:delete-draft-object" });
      }
    }
  }
  return { deleted: !skipped };
};

export const expungeManagedDraft = async (
  input: Required<Omit<DeleteManagedDraftInput, "requireExisting">>
) =>
  await withMailComposeLock(
    input.mailboxId,
    `source:${input.draftId}`,
    async () =>
      await deleteManagedDraft({
        ...input,
        canDelete: async (tx, messageId) => {
          if (!(await input.canDelete(tx, messageId))) {
            return false;
          }
          await assertComposeNotScheduled(
            {
              draftId: input.draftId,
              localId: input.draftId.replace(/^draft:/u, ""),
              mailboxId: input.mailboxId,
            },
            tx
          );
          return true;
        },
      })
  );

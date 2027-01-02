import { ORPCError } from "@orpc/server";
import type { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { withMailUpdate } from "../mail-updates";
import { createHeldSend } from "../scheduled-send/service";
import { composeMailOperations } from "./compose";
import { isDeferredMailDeliveryEnabled } from "./delivery-policy";
import type { MailInputs } from "./inputs";
import { assertSnippetFieldsResolved } from "./snippet-fields";

const MAX_DIRECT_SEND_BODY_BYTES = 1024 * 1024;
const MAX_DIRECT_SEND_ATTACHMENT_BYTES = 24 * 1024 * 1024;

export const dispatchOrdinaryMail = async ({
  allowUndoHold = true,
  context,
  mailboxId,
  message,
}: {
  allowUndoHold?: boolean;
  context: {
    db: typeof db;
    signal?: AbortSignal;
    userId: string;
  };
  mailboxId: string;
  message: MailInputs["sendMessage"]["message"];
}) => {
  if (allowUndoHold && isDeferredMailDeliveryEnabled()) {
    const [preferences] = await context.db
      .select({ undoSendEnabled: user.undoSendEnabled })
      .from(user)
      .where(eq(user.id, context.userId))
      .limit(1);
    if (preferences?.undoSendEnabled !== false) {
      return await createHeldSend({
        mailboxId,
        message,
        userId: context.userId,
      });
    }
  }
  let totalAttachmentBytes = 0;
  if (!isDeferredMailDeliveryEnabled()) {
    for (const asset of [
      ...message.inlineImages,
      ...message.attachments.filter((item) => !item.isInline),
    ]) {
      totalAttachmentBytes += asset.file?.size ?? asset.size;
    }
  }
  if (
    totalAttachmentBytes > MAX_DIRECT_SEND_ATTACHMENT_BYTES ||
    Buffer.byteLength(message.bodyHtml) + Buffer.byteLength(message.bodyText) >
      MAX_DIRECT_SEND_BODY_BYTES
  ) {
    throw new ORPCError("BAD_REQUEST", {
      data: { sendNotStarted: true },
      message: "This message is too large to send.",
    });
  }
  await assertSnippetFieldsResolved({ context, mailboxId, message });
  const sendOperationId = message.sendOperationId ?? message.localId;
  const sent = await withMailUpdate(
    composeMailOperations.sendMessage,
    "mailbox.changed",
    { trackedByManaged: true }
  )({
    context,
    input: { mailboxId, message: { ...message, snippetSource: undefined } },
  });
  return {
    canUndo: false,
    draftId: null,
    errorMessage: null,
    id: sent.id,
    mailboxId,
    remainingMs: 0,
    sendOperationId,
    status: "accepted" as const,
    threadId: sent.threadId ?? null,
    undoUntil: null,
  };
};

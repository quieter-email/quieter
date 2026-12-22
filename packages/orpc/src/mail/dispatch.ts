import { ORPCError } from "@orpc/server";
import type { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { withMailUpdate } from "../mail-updates";
import { productionMailboxTask } from "../personal-gmail/admission";
import { createHeldSend } from "../scheduled-send/service";
import { composeMailOperations } from "./compose";
import type { MailInputs } from "./inputs";
import { assertSnippetFieldsResolved } from "./snippet-fields";

const dispatchOrdinaryMailTask = async ({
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
  if (allowUndoHold) {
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
  if (
    Buffer.byteLength(message.bodyHtml) + Buffer.byteLength(message.bodyText) >
    1024 * 1024
  ) {
    throw new ORPCError("BAD_REQUEST", {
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

export const dispatchOrdinaryMail = productionMailboxTask(
  dispatchOrdinaryMailTask
);

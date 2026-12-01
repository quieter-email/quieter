import type { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import { withMailUpdate } from "../mail-updates";
import { createHeldSend } from "../scheduled-send/service";
import { composeMailOperations } from "./compose";
import type { MailInputs } from "./inputs";
import { assertSnippetFieldsResolved } from "./snippet-fields";

export const dispatchOrdinaryMail = async ({
  context,
  mailboxId,
  message,
}: {
  context: {
    db: typeof db;
    signal?: AbortSignal;
    userId: string;
  };
  mailboxId: string;
  message: MailInputs["sendMessage"]["message"];
}) => {
  const [preferences] = await context.db
    .select({ undoSendEnabled: user.undoSendEnabled })
    .from(user)
    .where(eq(user.id, context.userId))
    .limit(1);
  if (preferences?.undoSendEnabled === false) {
    await assertSnippetFieldsResolved({ context, mailboxId, message });
    const sendOperationId = message.sendOperationId ?? message.localId;
    const sent = await withMailUpdate(
      composeMailOperations.sendMessage,
      "mailbox.changed",
      { trackedByManaged: true }
    )({
      context,
      input: { mailboxId, message },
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
      undoUntil: null,
    };
  }
  return await createHeldSend({
    mailboxId,
    message,
    userId: context.userId,
  });
};

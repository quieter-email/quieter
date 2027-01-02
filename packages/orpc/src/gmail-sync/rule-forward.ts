import { ORPCError } from "@orpc/server";
import { getMessageAttachment, getMessageWithDetails } from "@quieter/gmail";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { buildComposeActionContent } from "@quieter/mail/compose/message-quote";
import {
  composeMessageEnvelopeSchema,
  dedupeAddresses,
} from "@quieter/mail/compose/schema";
import type { ManagedMailboxRuleAction } from "@quieter/mail/mailbox-organization";
import { isIncomingConversationMessage } from "@quieter/mail/messages";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";

import { sendGmailMessage } from "../gmail-compose";
import { assertOwnedGmailMailbox } from "../mailbox/access";

export const forwardGmailRule = async (input: {
  accessToken: string;
  action: Extract<ManagedMailboxRuleAction, { kind: "forward" }>;
  assertWorkActive: () => Promise<void>;
  mailboxId: string;
  operationId: string;
  snapshot: CapturedMailSnapshot;
  userId: string;
}): Promise<void> => {
  const { accessToken, action, mailboxId, operationId, snapshot, userId } =
    input;
  if (
    snapshot.headers.some(
      ({ name }) => name.toLowerCase() === "x-quieter-rule-forwarded"
    )
  ) {
    return;
  }
  if (
    snapshot.truncation.headers ||
    snapshot.headers.length === 0 ||
    !isIncomingConversationMessage(snapshot)
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "The original message could not be verified for forwarding.",
    });
  }
  await input.assertWorkActive();
  const mailbox = await assertOwnedGmailMailbox({ mailboxId, userId });
  const recipients = dedupeAddresses(action.recipients, [mailbox.emailAddress]);
  if (recipients.length !== action.recipients.length) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Automatic mail cannot go back to this mailbox or repeat recipients.",
    });
  }

  const signal = AbortSignal.timeout(45_000);
  const source = await getMessageWithDetails(accessToken, snapshot.id, signal);
  if (source.id !== snapshot.id || !isIncomingConversationMessage(source)) {
    throw new ORPCError("CONFLICT", {
      message: "The original message is no longer available for forwarding.",
    });
  }
  const content = buildComposeActionContent({
    action: "forward",
    authoredBodyText: "",
    message: {
      attachments: action.includeAttachments ? source.attachments : undefined,
      bodyHtml: source.bodyHtml,
      bodyText: source.bodyText,
      cc: source.cc,
      date: source.date,
      from: source.from,
      id: source.id,
      inlineImages: action.includeAttachments ? source.inlineImages : undefined,
      internalDate: source.internalDate,
      snippet: source.snippet,
      subject: source.subject?.trim() || "(No subject)",
      threadId: source.threadId,
      to: source.to,
    },
  });
  if (
    Buffer.byteLength(content.bodyHtml) + Buffer.byteLength(content.bodyText) >
    1024 * 1024
  ) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "This message is too large to send.",
    });
  }
  const message = composeMessageEnvelopeSchema.parse({
    attachments: content.attachments,
    bodyHtml: content.bodyHtml,
    bodyText: content.bodyText,
    headers: [
      { name: "Auto-Submitted", value: "auto-generated" },
      { name: "X-Quieter-Rule-Forwarded", value: operationId },
    ],
    inlineImages: content.inlineImages,
    localId: `rule:${operationId}`,
    recipients: { bcc: "", cc: "", to: recipients.join(", ") },
    replyContext: null,
    saveStatus: "idle",
    sendOperationId: operationId,
    subject: content.subject,
    updatedAt: Date.now(),
  });
  let remaining = MAX_SEND_PAYLOAD_BYTES;
  for (const asset of [...message.attachments, ...message.inlineImages]) {
    if (asset.size > remaining) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "These files are too large to send automatically.",
      });
    }
    if (!asset.gmailAttachmentId) {
      throw new Error("Missing Gmail attachment ID.");
    }
    const attachment = await getMessageAttachment(
      accessToken,
      snapshot.id,
      asset.gmailAttachmentId,
      signal
    );
    const bytes = Buffer.from(attachment.data ?? "", "base64url");
    if (bytes.length !== asset.size) {
      throw new ORPCError("CONFLICT", {
        message:
          "An original attachment is unavailable. The message was not sent.",
      });
    }
    asset.file = new File([bytes], asset.name, { type: asset.mimeType });
    remaining -= bytes.length;
  }
  await input.assertWorkActive();
  await sendGmailMessage(
    accessToken,
    mailboxId,
    message,
    signal,
    mailbox.organizationId,
    userId
  );
};

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { managedMailMessage } from "@quieter/database/schema";
import { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import { composeMessageInputSchema } from "@quieter/mail/compose/schema";
import { buildReplyContext } from "@quieter/mail/message-id";
import type { MessageListItem } from "@quieter/mail/messages";
import { and, eq, ne } from "drizzle-orm";

import { queriesMailOperations } from "../mail/queries";
import { getManagedMessageAttachment } from "../managed-mail/messages/attachments";
import { sendManagedMailboxMessage } from "../managed-mail/messages/send";
import { getManagedThread } from "../managed-mail/messages/service";
import { listVerificationCodes } from "../verification-codes";
import type { AgentActor } from "./access";

const messageSummary = (message: MessageListItem) => ({
  cc: message.cc,
  date: message.date,
  direction: message.direction,
  from: message.from,
  id: message.id,
  receivedAt: message.receivedAt,
  replyTo: message.replyTo,
  snippet: message.snippet,
  subject: message.subject,
  threadId: message.threadId,
  to: message.to,
});

const loadPublishedMessage = async (mailboxId: string, messageId: string) => {
  const [message] = await db
    .select({
      messageHeaderId: managedMailMessage.messageHeaderId,
      references: managedMailMessage.references,
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, mailboxId),
        eq(managedMailMessage.id, messageId),
        ne(managedMailMessage.mailboxState, "draft")
      )
    )
    .limit(1);
  if (message === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }
  return message;
};

export const executeAgentMailAction = async (
  actor: AgentActor & { mailboxId: string },
  action: "search" | "thread" | "attachment" | "send",
  input: unknown
) => {
  const { mailboxId, userId } = actor;
  switch (action) {
    case "search": {
      const { pageToken, query } = agentInboxInputs.search.parse(input);
      const page = await queriesMailOperations.listThreads({
        context: { userId },
        input: { category: "inbox", mailboxId, pageToken, query },
      });
      return {
        messages: page.messages.map(messageSummary),
        nextPageToken: page.nextPageToken,
      };
    }
    case "thread": {
      const { threadId } = agentInboxInputs.thread.parse(input);
      const thread = await getManagedThread({ mailboxId, threadId, userId });
      const messages = thread.messages.filter(
        (message) => message.draftId === undefined
      );
      if (messages.length === 0) {
        throw new ORPCError("NOT_FOUND", {
          message: "Message thread not found.",
        });
      }
      const { items } = await listVerificationCodes({
        mailboxId,
        scope: { mode: "threads", threadIds: [threadId] },
        userId,
      });
      const [latestCode] = items;
      return {
        messages: messages.map((message) => ({
          ...messageSummary(message),
          attachments: [
            ...(message.attachments ?? []),
            ...(message.inlineImages ?? []),
          ],
          bodyHtml: message.bodyHtml,
          bodyText: message.bodyText,
          verificationCode:
            latestCode?.messageId === message.id
              ? {
                  code: latestCode.code,
                  expiresAt: latestCode.expiresAt.toISOString(),
                  service: latestCode.service,
                }
              : undefined,
        })),
        threadId,
      };
    }
    case "attachment": {
      const { attachmentId, messageId } =
        agentInboxInputs.attachment.parse(input);
      await loadPublishedMessage(mailboxId, messageId);
      const { file, size } = await getManagedMessageAttachment({
        attachmentId,
        mailboxId,
        messageId,
        userId,
      });
      return {
        attachmentId,
        base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
        fileName: file.name,
        mimeType: file.type,
        size,
      };
    }
    case "send": {
      if (!actor.canSend) {
        throw new ORPCError("FORBIDDEN", {
          message: "This agent cannot send mail.",
        });
      }
      const { operationId, replyToMessageId, subject, text, to } =
        agentInboxInputs.send.parse(input);
      const parent =
        replyToMessageId === undefined
          ? undefined
          : await loadPublishedMessage(mailboxId, replyToMessageId);
      const message = composeMessageInputSchema.safeParse({
        attachments: [],
        bodyHtml: "",
        bodyText: text,
        inlineImages: [],
        localId: `agent:${actor.credentialId}:${operationId}`,
        recipients: { bcc: "", cc: "", to: to.join(", ") },
        replyContext:
          parent &&
          buildReplyContext({
            messageHeaderId: parent.messageHeaderId ?? undefined,
            references: parent.references ?? undefined,
            threadId: parent.threadId,
          }),
        saveStatus: "idle",
        sendOperationId: operationId,
        subject,
        updatedAt: Date.now(),
      });
      if (!message.success) {
        throw new ORPCError("BAD_REQUEST", {
          message: message.error.issues[0]?.message,
        });
      }
      const receipt = await sendManagedMailboxMessage({
        agentCredentialId: actor.credentialId,
        mailboxId,
        message: message.data,
        userId,
      });
      return {
        id: receipt.id,
        idempotent: receipt.idempotent === true,
        messageId: receipt.messageId,
        threadId: receipt.threadId,
      };
    }
    default: {
      const unexpected: never = action;
      return unexpected;
    }
  }
};

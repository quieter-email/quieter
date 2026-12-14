import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { managedMailMessage } from "@quieter/database/schema";
import type { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import { composeMessageInputSchema } from "@quieter/mail/compose/schema";
import { buildReplyContext } from "@quieter/mail/message-id";
import type { MessageListItem } from "@quieter/mail/messages";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";

import { replayAgentMailSend } from "../mail-send";
import { queriesMailOperations } from "../mail/queries";
import { getManagedMessageAttachment } from "../managed-mail/messages/attachments";
import { sendManagedMailboxMessage } from "../managed-mail/messages/send";
import { getManagedThread } from "../managed-mail/messages/service";
import { managedAllMailCondition } from "../managed-mail/messages/visibility";
import { hashRequest } from "../request-hash";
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

const loadReplyParent = async (mailboxId: string, messageId: string) => {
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
        managedAllMailCondition
      )
    )
    .limit(1);
  if (message === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }
  return message;
};

type AgentMailbox = AgentActor & { mailboxId: string };

export const searchAgentInbox = async (
  actor: AgentMailbox,
  input: z.output<typeof agentInboxInputs.search>
) => {
  const { mailboxId, userId } = actor;
  const { inboxOnly = false, pageToken, query, receivedAfter } = input;
  const page = await queriesMailOperations.listThreads({
    context: { userId },
    input: {
      category: inboxOnly ? "inbox" : "all",
      mailboxId,
      pageToken,
      query,
      scope: inboxOnly ? undefined : "all_mail",
    },
    managedProjection: "summary",
    receivedAfter:
      receivedAfter === undefined ? undefined : new Date(receivedAfter),
  });
  return {
    messages: page.messages.map(messageSummary),
    nextPageToken: page.nextPageToken,
  };
};

export const getAgentThread = async (
  actor: AgentMailbox,
  input: z.output<typeof agentInboxInputs.thread>
) => {
  const { mailboxId, userId } = actor;
  const { threadId } = input;
  const { messages, nextPageToken, bodyOmitted } = await getManagedThread({
    mailboxId,
    page: { messageId: input.messageId, pageToken: input.pageToken },
    scope: "all_mail",
    threadId,
    userId,
  });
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
      bodyOmitted: bodyOmitted === true ? true : undefined,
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
    nextPageToken,
    threadId,
  };
};

export const getAgentAttachment = async (
  actor: AgentMailbox,
  input: z.output<typeof agentInboxInputs.attachment>
) => {
  const { mailboxId, userId } = actor;
  const { attachmentId, messageId } = input;
  const { file, size } = await getManagedMessageAttachment({
    attachmentId,
    // The Worker holds the raw MIME, decoded parts and a base64 JSON response.
    limits: {
      maxAttachmentBytes: 4 * 1024 * 1024,
      maxRawBytes: 8 * 1024 * 1024,
    },
    mailboxId,
    messageId,
    scope: "all_mail",
    userId,
  });
  return {
    attachmentId,
    base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
    fileName: file.name,
    mimeType: file.type,
    size,
  };
};

export const sendAgentMessage = async (
  actor: AgentMailbox,
  input: z.output<typeof agentInboxInputs.send>
) => {
  const { mailboxId, userId } = actor;
  if (!actor.canSend) {
    throw new ORPCError("FORBIDDEN", {
      message: "This agent cannot send mail.",
    });
  }
  const { operationId, replyToMessageId, subject, text, to } = input;
  const agent = {
    credentialId: actor.credentialId,
    idempotencyKey: `agent:${actor.credentialId}:${mailboxId}:${operationId}`,
    requestHash: hashRequest(input),
    secretVersion: actor.secretVersion,
  };
  const replay = await replayAgentMailSend({
    ...agent,
    mailboxId,
    organizationId: actor.organizationId,
  });
  if (replay) {
    return replay;
  }
  const parent =
    replyToMessageId === undefined
      ? undefined
      : await loadReplyParent(mailboxId, replyToMessageId);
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
    agent,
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
};

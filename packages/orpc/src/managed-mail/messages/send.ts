import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  managedMailMessage,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";
import {
  buildMimeMessage,
  normalizeComposeBodyHtml,
} from "@quieter/mail/compose/mime";
import {
  extractMailAddress,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import type { composeMessageInputSchema } from "@quieter/mail/compose/schema";
import { resolveMailSender } from "@quieter/mail/compose/sender";
import { parseRawMailMessage } from "@quieter/mail/raw-message";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";

import { sendPreparedMail } from "../../mail-send";
import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { resolveComposeSenderAddress } from "../../mailbox/sender";
import {
  buildOpenTrackingHtmlTransform,
  resolveOrganizationMailOpenTracking,
} from "../../organization-mail-delivery";
import { OrganizationMailSendError } from "../../organization-mail-policy";
import { hashRequest } from "../../request-hash";

export const sendManagedMailboxMessage = async (input: {
  agent?: {
    secretVersion: string;
    credentialId: string;
    idempotencyKey: string;
    requestHash: string;
  };
  mailboxId: string;
  message: z.infer<typeof composeMessageInputSchema>;
  onSubmission?: () => void;
  userId: string;
}) => {
  const selectedMailbox = await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["responder", "manager"],
    userId: input.userId,
  });
  const { organizationId } = selectedMailbox;
  if (organizationId === null) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Managed mailbox team is missing.",
    });
  }
  const { message } = input;
  const requestedAddress = message.senderAddress?.trim().toLowerCase();
  const idempotencyKey =
    input.agent?.idempotencyKey ??
    `compose:${input.mailboxId}:${message.sendOperationId ?? message.localId}`;
  const [prior] = input.agent
    ? []
    : await db
        .select({
          sender: sql<
            string | null
          >`${organizationMailSendIdempotency.snapshot}->>'sender'`,
          status: organizationMailSendIdempotency.status,
        })
        .from(organizationMailSendIdempotency)
        .where(
          and(
            eq(organizationMailSendIdempotency.organizationId, organizationId),
            eq(organizationMailSendIdempotency.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);
  const draftId = message.draftId ?? `draft:${message.localId}`;
  const [draft] = await db
    .select({
      id: managedMailMessage.id,
      updatedAt: managedMailMessage.updatedAt,
    })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.mailboxId),
        eq(managedMailMessage.providerMessageId, draftId),
        eq(managedMailMessage.mailboxState, "draft")
      )
    )
    .limit(1);
  const files = await Promise.all(
    [
      ...message.inlineImages,
      ...message.attachments.filter((attachment) => !attachment.isInline),
    ].map(async (attachment) => {
      if (!(attachment.file instanceof Blob)) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "An attachment is missing its file content. Attach the file again.",
        });
      }
      return {
        contentId: attachment.contentId,
        hash: createHash("sha256")
          .update(Buffer.from(await attachment.file.arrayBuffer()))
          .digest("hex"),
        mimeType: attachment.mimeType,
        name: attachment.name,
      };
    })
  );
  const requestHash =
    input.agent?.requestHash ??
    hashRequest({
      bodyHtml: normalizeComposeBodyHtml(message),
      bodyText: message.bodyText,
      files,
      followUpReminder: message.followUpReminder,
      headers: message.headers,
      recipients: message.recipients,
      replyContext: message.replyContext,
      senderAddress:
        requestedAddress === selectedMailbox.emailAddress.toLowerCase()
          ? undefined
          : requestedAddress || undefined,
      senderName: message.senderName?.trim() || undefined,
      subject: message.subject,
    });
  if (draft !== undefined) {
    const [boundSend] = await db
      .select()
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(organizationMailSendIdempotency.organizationId, organizationId),
          sql`${organizationMailSendIdempotency.snapshot}->>'draftId' = ${draft.id}`,
          sql`${organizationMailSendIdempotency.snapshot}->>'draftUpdatedAt' = ${draft.updatedAt.toISOString()}`,
          inArray(organizationMailSendIdempotency.status, [
            "submitting",
            "unknown",
            "accepted",
            "completed",
          ])
        )
      )
      .limit(1);
    if (
      boundSend !== undefined &&
      boundSend.idempotencyKey !== idempotencyKey
    ) {
      throw new ORPCError("CONFLICT", {
        data: { draftConflict: true },
        message:
          "This draft already has a send attempt from another editor. Check Sent before recovering your changes as a new draft.",
      });
    }
  }
  if (
    (prior === undefined ||
      prior.status === "prepared" ||
      prior.status === "rejected") &&
    ((draft !== undefined &&
      message.baseRevision !== draft.updatedAt.toISOString()) ||
      (draft === undefined && !!message.draftId))
  ) {
    throw new ORPCError("CONFLICT", {
      data: { draftConflict: true },
      message: "This draft changed elsewhere. Reopen it before sending again.",
    });
  }
  const id = randomUUID();
  const sentAt = new Date();
  const senderAddress =
    prior?.sender && prior.status !== "prepared" && prior.status !== "rejected"
      ? extractMailAddress(prior.sender)
      : await resolveComposeSenderAddress({
          mailbox: selectedMailbox,
          mode: "send",
          senderAddress: requestedAddress,
        });
  const messageHeaderId = `<${id}@${senderAddress.split("@")[1]}>`;
  const openTrackingEnabled = await resolveOrganizationMailOpenTracking({
    organizationId,
  });
  const raw = await buildMimeMessage(message, {
    from: resolveMailSender(selectedMailbox, message.senderName, senderAddress),
    messageId: messageHeaderId,
    omitBccHeader: true,
    replyTo: senderAddress,
    sentAt,
    ...buildOpenTrackingHtmlTransform({ messageHeaderId, openTrackingEnabled }),
  });
  const parsed = await parseRawMailMessage(raw);
  try {
    const result = await sendPreparedMail({
      agentSecretVersion: input.agent?.secretVersion,
      authorizeSender: async (address, transaction) => {
        await resolveComposeSenderAddress(
          { mailbox: selectedMailbox, mode: "send", senderAddress: address },
          transaction
        );
      },
      id,
      idempotencyKey,
      messageHeaderId,
      onSubmission: input.onSubmission,
      organizationId,
      raw,
      requestHash,
      snapshot: {
        actorUserId: input.userId,
        agentCredentialId: input.agent?.credentialId,
        attachments: parsed.attachments.map((attachment, partIndex) => ({
          ...attachment,
          partIndex,
        })),
        bcc: splitMailAddressList(message.recipients.bcc).map(
          extractMailAddress
        ),
        bodyHtml: parsed.bodyHtml ?? "",
        bodyText: parsed.bodyText ?? "",
        cc: splitMailAddressList(message.recipients.cc).map(extractMailAddress),
        draftId: draft?.id,
        draftUpdatedAt: draft?.updatedAt.toISOString(),
        followUpReminder: message.followUpReminder,
        headers: parsed.headers,
        kind: "mailbox",
        mailboxId: input.mailboxId,
        rawSizeBytes: Buffer.byteLength(raw),
        replyTo: [senderAddress],
        sender: parsed.from,
        sentAt: sentAt.toISOString(),
        subject: message.subject,
        tags: [],
        threadId: message.replyContext?.threadId,
        to: splitMailAddressList(message.recipients.to).map(extractMailAddress),
      },
    });
    return {
      draftCleanupHandled: true,
      id: result.id,
      idempotent: result.idempotent,
      messageId: result.messageId,
      threadId: result.threadId,
    };
  } catch (error) {
    if (error instanceof OrganizationMailSendError) {
      if (error.code === "agent_send_limit" && input.agent) {
        throw new ORPCError("AGENT_SEND_LIMIT", {
          cause: error,
          data: { retryAfterSeconds: error.retryAfterSeconds },
          message: error.message,
          status: 429,
        });
      }
      if (error.status === 429) {
        throw new ORPCError("TOO_MANY_REQUESTS", {
          cause: error,
          message: error.message,
        });
      }
      const code = error.status === 403 ? "FORBIDDEN" : "BAD_REQUEST";
      throw new ORPCError(code, {
        cause: error,
        message: error.message,
        status: error.status,
      });
    }
    throw error;
  }
};

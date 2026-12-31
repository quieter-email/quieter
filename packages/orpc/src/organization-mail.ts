import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { parseRawMailMessage } from "@quieter/mail/raw-message";
import {
  getSendEnvelopeAddress,
  sendAttachmentListResourcesSchema,
} from "@quieter/mail/send";
import type { SendMessageInput, SendMessageResult } from "@quieter/mail/send";
import { buildSendMimeMessage } from "@quieter/mail/send-mime";
import { z } from "zod";

import { sendPreparedMail } from "./mail-send";
import {
  buildOpenTrackingHtmlTransform,
  resolveOrganizationMailOpenTracking,
} from "./organization-mail-delivery";
import { OrganizationMailSendError } from "./organization-mail-policy";
import { hashRequest } from "./request-hash";

export { ORGANIZATION_API_KEY_CONFIG_ID } from "@quieter/auth/organization-api-key";
export { organizationHasBillingFeature } from "@quieter/billing/entitlements";
export {
  assertOrganizationOwnsVerifiedSenderDomain,
  OrganizationMailSendError,
} from "./organization-mail-policy";
export { sendMessageInputSchema } from "@quieter/mail/send";
export type { SendMessageInput, SendMessageResult } from "@quieter/mail/send";

export const sendOrganizationMailMessage = async (input: {
  authorizeSender?: Parameters<typeof sendPreparedMail>[0]["authorizeSender"];
  message: SendMessageInput;
  organizationId: string;
}): Promise<SendMessageResult> => {
  const { message, organizationId } = input;
  sendAttachmentListResourcesSchema.parse(message.attachments);
  const id = randomUUID();
  const idempotencyKey = message.idempotencyKey ?? id;
  const sentAt = new Date();
  const messageHeaderId = `<${id}@${getSendEnvelopeAddress(message.from).split("@").at(1)}>`;
  const openTrackingEnabled = await resolveOrganizationMailOpenTracking({
    openTracking: message.openTracking,
    organizationId,
  });
  const built = await buildSendMimeMessage(message, {
    messageId: messageHeaderId,
    sentAt,
    ...buildOpenTrackingHtmlTransform({ messageHeaderId, openTrackingEnabled }),
  });
  const parsed = await parseRawMailMessage(built.raw);
  try {
    const result = await sendPreparedMail({
      authorizeSender: input.authorizeSender,
      id,
      idempotencyKey,
      messageHeaderId,
      organizationId,
      raw: built.raw,
      requestHash: hashRequest({ ...message, idempotencyKey }),
      snapshot: {
        attachments: parsed.attachments.map((attachment, partIndex) => ({
          ...attachment,
          partIndex,
        })),
        bcc: built.bcc,
        bodyHtml: built.bodyHtml,
        bodyText: message.text ?? "",
        cc: built.cc,
        headers: parsed.headers,
        kind: "api",
        metadata: message.metadata,
        rawSizeBytes: built.rawSizeBytes,
        replyTo: built.replyTo,
        sender: parsed.from,
        sentAt: sentAt.toISOString(),
        subject: message.subject,
        tags: message.tags,
        to: built.to,
      },
    });
    return {
      idempotencyKey,
      idempotent: result.idempotent,
      messageId: result.messageId,
      sent: result.sent,
    };
  } catch (error) {
    if (error instanceof ORPCError) {
      const admission = z.object({ reason: z.string() }).safeParse(error.data);
      if (admission.success) {
        throw new OrganizationMailSendError(error.message, error.status, {
          code: admission.data.reason,
        });
      }
      if (error.code === "CONFLICT") {
        const data: unknown = error.data;
        const conflict =
          typeof data === "object" &&
          data !== null &&
          "idempotencyConflict" in data &&
          data.idempotencyConflict === true;
        throw new OrganizationMailSendError(
          conflict
            ? error.message
            : "The send may still be in progress. Look up its status with the same idempotency key before retrying.",
          error.status,
          { code: conflict ? "idempotency_conflict" : "send_uncertain" }
        );
      }
      const codes: Record<number, string> = {
        400: "invalid_message",
        403: "send_forbidden",
        429: "rate_limited",
        502: "send_rejected",
      };
      throw new OrganizationMailSendError(error.message, error.status, {
        code: codes[error.status] ?? "request_failed",
      });
    }
    throw error;
  }
};

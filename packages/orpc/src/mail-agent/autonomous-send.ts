import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import { getGmailMessageMetadata } from "@quieter/gmail";
import { textToComposeBodyHtml } from "@quieter/mail/compose/body-html";
import { buildComposeActionContent } from "@quieter/mail/compose/message-quote";
import {
  composeMessageInputSchema,
  extractMailAddress,
  getMailAddressKey,
} from "@quieter/mail/compose/schema";
import { pickReplySenderAddress } from "@quieter/mail/compose/sender";
import { buildReplyContext } from "@quieter/mail/message-id";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";
import { z } from "zod";

import { recordAiGeneratedMailBody } from "../ai-mail-authorship";
import { callGmail } from "../gmail-request";
import { dispatchOrdinaryMail } from "../mail/dispatch";
import { queriesMailOperations } from "../mail/queries";
import { assertAccessibleMailbox } from "../mailbox/service";
import { getManagedMessageAttachments } from "../managed-mail/messages/attachments";
import { getManagedMessageInspector } from "../managed-mail/messages/service";
import { hashRequest } from "../request-hash";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";

export const autonomousSendCapabilities = {
  forward_mail: {
    description:
      "Forward the complete incoming message to addresses stated in the saved instruction. Include attachments unless the instruction excludes them.",
    effect: "send",
  },
  reply_mail: {
    description:
      "Send a reply to the verified original sender of the incoming message. Use only for an explicit request to send a reply.",
    effect: "send",
  },
  send_mail: {
    description:
      "Send a new plain-text email to addresses stated in the saved instruction. Use forward_mail to forward the original message.",
    effect: "send",
  },
} as const satisfies Record<
  string,
  Pick<AutonomousTool, "description" | "effect">
>;

const addressSchema = z.email().max(254);
const bodySchema = z.string().trim().min(1).max(8000);
const forwardSchema = z.strictObject({});
const replySchema = z.strictObject({ bodyText: bodySchema });
const sendSchema = z.strictObject({
  bodyText: bodySchema,
  subject: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .regex(/^[^\r\n]+$/u),
});

type Outgoing =
  | { kind: "forward"; to: string[]; includeAttachments: boolean }
  | ({ kind: "reply" } & z.output<typeof replySchema>)
  | ({ kind: "send"; to: string[] } & z.output<typeof sendSchema>);

const checkSource = async (
  input: AutonomousContext,
  kind: Outgoing["kind"]
) => {
  const { context, mailboxId, message } = input;
  const scope = { mailboxId, messageId: message.id, userId: context.userId };
  const mailbox = await assertAccessibleMailbox(scope);
  if (
    !mailbox.capabilities.canSend ||
    mailbox.emailAddress !== input.mailboxAddress
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "This action can no longer send from this mailbox.",
    });
  }
  const source =
    mailbox.provider === "managed"
      ? await getManagedMessageInspector(scope)
      : await callGmail(context, mailboxId, async (token, signal) => {
          const metadata = await getGmailMessageMetadata(
            token,
            message.id,
            signal
          );
          return metadata.payload;
        });
  const headers = source?.headers ?? [];
  if (
    headers.length === 0 ||
    headers.some(({ name, value }) => {
      const key = name.toLowerCase();
      if (key === "x-quieter-rule-forwarded") {
        return true;
      }
      if (key === "auto-submitted") {
        const auto = value.split(";")[0]?.trim().toLowerCase();
        return auto !== "no" && (kind === "reply" || auto !== "auto-generated");
      }
      return (
        kind === "reply" &&
        (key === "list-id" ||
          key === "x-auto-response-suppress" ||
          (key === "return-path" && value.trim() === "<>"))
      );
    })
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "The action stopped to prevent an automatic mail loop.",
    });
  }
  return mailbox.provider;
};

const loadQuotedFiles = async (
  input: AutonomousContext,
  content: Pick<
    ReturnType<typeof buildComposeActionContent>,
    "attachments" | "inlineImages"
  >,
  provider: Awaited<ReturnType<typeof checkSource>>
) => {
  const { mailboxId, message, context } = input;
  const assets = [...content.attachments, ...content.inlineImages];
  if (!assets.length) {
    return content;
  }
  if (
    assets.reduce((total, asset) => total + asset.size, 0) >
    MAX_SEND_PAYLOAD_BYTES
  ) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "These files are too large to send automatically.",
    });
  }
  const files = new Map<string, File>();
  if (provider === "managed") {
    const stored = await getManagedMessageAttachments({
      attachmentIds: assets.map((asset) => asset.gmailAttachmentId),
      mailboxId,
      messageId: message.id,
      userId: context.userId,
    });
    for (const { attachmentId, file } of stored) {
      files.set(attachmentId, file);
    }
  } else {
    for (const asset of assets) {
      const { file } = await queriesMailOperations.getAttachment({
        context,
        input: {
          attachmentId: asset.gmailAttachmentId,
          fileName: asset.name,
          mailboxId,
          messageId: message.id,
          mimeType: asset.mimeType,
        },
      });
      files.set(asset.gmailAttachmentId, file);
    }
  }
  const attach = <T extends (typeof assets)[number]>(asset: T) => {
    const file = files.get(asset.gmailAttachmentId);
    if (!file || file.size !== asset.size) {
      throw new ORPCError("CONFLICT", {
        message:
          "An original attachment is unavailable. The message was not sent.",
      });
    }
    return { ...asset, file };
  };
  return {
    attachments: content.attachments.map(attach),
    inlineImages: content.inlineImages.map(attach),
  };
};

export const getInstructionRecipients = (instruction: string): string[] => {
  const tokens = instruction.split(/[\s<>()[\]{},;:"]+/u);
  return tokens
    .map((token) => token.replace(/[.!?]$/u, "").toLowerCase())
    .filter((token) => addressSchema.safeParse(token).success);
};

const prepareSend = (input: AutonomousContext, outgoing: Outgoing) => {
  const { message, mailboxAddress, mailboxId, context } = input;
  const sender = extractMailAddress(message.from ?? "");
  const to = outgoing.kind === "reply" ? [sender] : outgoing.to;
  if (outgoing.kind === "reply") {
    if (
      message.senderDomainAuthenticated !== true ||
      !addressSchema.safeParse(sender).success ||
      (message.replyTo &&
        getMailAddressKey(message.replyTo) !== sender.toLowerCase())
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "An automatic reply needs one verified sender with no redirected reply address.",
      });
    }
  } else {
    const literals = new Set(getInstructionRecipients(input.instruction));
    if (
      !to.length ||
      to.some((address) => !literals.has(address.toLowerCase()))
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Every recipient must be written in the saved action.",
      });
    }
  }
  const own = new Set(
    [mailboxAddress, ...(message.deliveredTo ?? [])].map(getMailAddressKey)
  );
  const wildcard = mailboxAddress.startsWith("*@");
  if (
    new Set(to.map(getMailAddressKey)).size !== to.length ||
    to.some(
      (address) =>
        own.has(getMailAddressKey(address)) ||
        (wildcard &&
          address.toLowerCase().endsWith(mailboxAddress.slice(1).toLowerCase()))
    )
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Automatic mail cannot go back to this mailbox or repeat recipients.",
    });
  }
  const deliveryEnvelopeSender = wildcard
    ? pickReplySenderAddress({
        cc: [],
        deliveredTo: message.deliveredTo ?? [],
        from: message.from ?? "",
        isOutbound: false,
        mailboxAddress,
        senderDomain: mailboxAddress.slice(2),
        to: [],
      })
    : undefined;
  if (wildcard && !deliveryEnvelopeSender) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "The action could not verify which address received this message.",
    });
  }
  const authored = outgoing.kind === "forward" ? "" : outgoing.bodyText;
  const content =
    outgoing.kind === "send"
      ? {
          attachments: [],
          bodyHtml: textToComposeBodyHtml(authored),
          bodyText: authored,
          draftAnchor: null,
          inlineImages: [],
          subject: outgoing.subject,
        }
      : buildComposeActionContent({
          action: outgoing.kind,
          authoredBodyText: authored,
          message:
            outgoing.kind === "forward" && !outgoing.includeAttachments
              ? { ...message, attachments: [] }
              : message,
        });
  const digest = hashRequest({
    mailboxId,
    operation: outgoing.kind,
    runId: input.runId,
  });
  const sendOperationId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  return {
    execute: async () => {
      const provider = await checkSource(input, outgoing.kind);
      const files = await loadQuotedFiles(input, content, provider);
      const envelope = composeMessageInputSchema.parse({
        attachments: files.attachments,
        bodyHtml: content.bodyHtml,
        bodyText: content.bodyText,
        draftAnchor: content.draftAnchor,
        headers: [
          {
            name: "Auto-Submitted",
            value:
              outgoing.kind === "reply" ? "auto-replied" : "auto-generated",
          },
          { name: "X-Quieter-Rule-Forwarded", value: "action" },
        ],
        inlineImages: files.inlineImages,
        localId: sendOperationId,
        recipients: { bcc: "", cc: "", to: to.join(", ") },
        replyContext:
          outgoing.kind === "reply" ? buildReplyContext(message) : null,
        saveStatus: "idle",
        sendOperationId,
        senderAddress: deliveryEnvelopeSender,
        subject: content.subject,
        updatedAt: Date.now(),
      });
      if (authored) {
        await recordAiGeneratedMailBody({
          bodyText: authored,
          mailboxId,
          userId: context.userId,
        });
      }
      await input.assertActive();
      input.signal.throwIfAborted();
      const sent = await dispatchOrdinaryMail({
        allowUndoHold: false,
        context: { ...context, db },
        mailboxId,
        message: envelope,
      });
      if (sent.status !== "accepted" || !sent.id) {
        throw new Error("The mailbox did not confirm the send.");
      }
      return { id: sent.id, status: "sent" };
    },
    review: {
      attachments: content.attachments.map((asset) => asset.name),
      bodyText: authored,
      inlineImages: content.inlineImages.length,
      operation: outgoing.kind,
      originalMessageId: message.id,
      sender: deliveryEnvelopeSender ?? mailboxAddress,
      subject: content.subject,
      to,
    },
  };
};

export const createAutonomousSendTools = (
  input: AutonomousContext & {
    automation: NonNullable<ActionSpecification["automation"]>;
  }
): AutonomousTool[] => [
  {
    ...autonomousSendCapabilities.forward_mail,
    id: "forward_mail",
    prepare: () =>
      prepareSend(input, {
        includeAttachments: input.automation.includeAttachments,
        kind: "forward",
        to: input.automation.forwardTo,
      }),
    schema: forwardSchema,
  },
  {
    ...autonomousSendCapabilities.reply_mail,
    id: "reply_mail",
    prepare: (args) =>
      prepareSend(input, { kind: "reply", ...replySchema.parse(args) }),
    schema: replySchema,
  },
  {
    ...autonomousSendCapabilities.send_mail,
    id: "send_mail",
    prepare: (args) =>
      prepareSend(input, {
        kind: "send",
        to: input.automation.sendTo,
        ...sendSchema.parse(args),
      }),
    schema: sendSchema,
  },
];

import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import { getGmailMessageMetadata } from "@quieter/gmail";
import { textToComposeBodyHtml } from "@quieter/mail/compose/body-html";
import { buildComposeActionContent } from "@quieter/mail/compose/message-quote";
import {
  composeMessageInputSchema,
  composeSaveDraftInputSchema,
  extractMailAddress,
  getMailAddressKey,
} from "@quieter/mail/compose/schema";
import { pickReplySenderAddress } from "@quieter/mail/compose/sender";
import { buildReplyContext } from "@quieter/mail/message-id";
import { scheduledSendTimeSchema } from "@quieter/mail/scheduled-send";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";
import { z } from "zod";

import { recordAiGeneratedMailBody } from "../ai-mail-authorship";
import { callGmail } from "../gmail-request";
import { withMailUpdate } from "../mail-updates";
import { composeMailOperations } from "../mail/compose";
import { dispatchOrdinaryMail } from "../mail/dispatch";
import { queriesMailOperations } from "../mail/queries";
import { assertAccessibleMailbox } from "../mailbox/service";
import { getManagedMessageAttachments } from "../managed-mail/messages/attachments";
import { getManagedMessageInspector } from "../managed-mail/messages/service";
import { hashRequest } from "../request-hash";
import {
  createScheduledSend,
  validateScheduledSendTime,
} from "../scheduled-send/service";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import { agentOperationId } from "./catalog";

export const autonomousSendCapabilities = {
  draft_mail: {
    description:
      "Save a new unsent draft with the recipients from the saved action or an empty To field if none were specified.",
    effect: "write",
  },
  draft_reply: {
    description:
      "Save an unsent reply draft addressed to the verified original sender of the incoming message.",
    effect: "write",
  },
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
  schedule_mail: {
    description:
      "Schedule a new email to the saved recipients. Choose an ISO sendAt with offset at least a minute in the future and a named timeZone.",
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

const scheduleSchema = sendSchema.extend(scheduledSendTimeSchema.shape);

type Outgoing =
  | { kind: "forward"; to: string[]; includeAttachments: boolean }
  | ({ kind: "reply" | "draft_reply" } & z.output<typeof replySchema>)
  | ({ kind: "send" | "draft_mail"; to: string[] } & z.output<
      typeof sendSchema
    >)
  | ({ kind: "schedule_mail"; to: string[] } & z.output<typeof scheduleSchema>);

export const checkSource = async (
  input: AutonomousContext,
  kind: Outgoing["kind"]
) => {
  const reply = kind === "reply" || kind === "draft_reply";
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
        return auto !== "no" && (reply || auto !== "auto-generated");
      }
      return (
        reply &&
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
    provider === "managed" &&
    assets.reduce((total, asset) => total + asset.size, 0) >
      MAX_SEND_PAYLOAD_BYTES
  ) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "These files are too large to send automatically.",
    });
  }
  const files = new Map<string, File>();
  let total = 0;
  const store = (id: string, file: File) => {
    total += file.size;
    if (total > MAX_SEND_PAYLOAD_BYTES) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "These files are too large to send automatically.",
      });
    }
    files.set(id, file);
  };
  if (provider === "managed") {
    const stored = await getManagedMessageAttachments({
      attachmentIds: assets.map((asset) => asset.gmailAttachmentId),
      mailboxId,
      messageId: message.id,
      userId: context.userId,
    });
    for (const { attachmentId, file } of stored) {
      store(attachmentId, file);
    }
  } else {
    for (let index = 0; index < assets.length; index += 2) {
      await Promise.all(
        assets.slice(index, index + 2).map(async (asset) => {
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
          store(asset.gmailAttachmentId, file);
        })
      );
    }
  }
  const attach = <T extends (typeof assets)[number]>(asset: T) => {
    const file = files.get(asset.gmailAttachmentId);
    if (!file || (file.size === 0 && asset.size > 0)) {
      throw new ORPCError("CONFLICT", {
        message:
          "An original attachment is unavailable. The message was not sent.",
      });
    }
    return { ...asset, file, size: file.size };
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

export const assertAutonomousRecipients = (
  { mailboxAddress, message }: AutonomousContext,
  to: string[]
) => {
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
};

const prepareSend = (input: AutonomousContext, outgoing: Outgoing) => {
  const { message, mailboxAddress, mailboxId, context } = input;
  const sender = extractMailAddress(message.from ?? "");
  const reply = outgoing.kind === "reply" || outgoing.kind === "draft_reply";
  const draft =
    outgoing.kind === "draft_mail" || outgoing.kind === "draft_reply";
  const to = "to" in outgoing ? outgoing.to : [sender];
  if (reply) {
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
      (!draft && !to.length) ||
      to.some((address) => !literals.has(address.toLowerCase()))
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Every recipient must be written in the saved action.",
      });
    }
  }
  assertAutonomousRecipients(input, to);
  const wildcard = mailboxAddress.startsWith("*@");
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
    "subject" in outgoing
      ? {
          attachments: [],
          bodyHtml: textToComposeBodyHtml(authored),
          bodyText: authored,
          draftAnchor: null,
          inlineImages: [],
          subject: outgoing.subject,
        }
      : buildComposeActionContent({
          action: reply ? "reply" : "forward",
          authoredBodyText: authored,
          message:
            outgoing.kind === "forward" && !outgoing.includeAttachments
              ? { ...message, attachments: [] }
              : message,
        });
  const sendOperationId = agentOperationId(
    hashRequest({
      mailboxId,
      operation: outgoing.kind,
      runId: input.runId,
    })
  );
  return {
    preflight: async () => {
      if (outgoing.kind === "schedule_mail") {
        validateScheduledSendTime(outgoing.sendAt);
      }
      const provider = await checkSource(input, outgoing.kind);
      const files = await loadQuotedFiles(input, content, provider);
      const composed = {
        attachments: files.attachments,
        bodyHtml: content.bodyHtml,
        bodyText: content.bodyText,
        draftAnchor: content.draftAnchor,
        inlineImages: files.inlineImages,
        localId: sendOperationId,
        recipients: { bcc: "", cc: "", to: to.join(", ") },
        replyContext: reply ? buildReplyContext(message) : null,
        saveStatus: "idle",
        senderAddress: deliveryEnvelopeSender,
        subject: content.subject,
        updatedAt: Date.now(),
      };
      const recordAuthorship = async () => {
        if (authored) {
          await recordAiGeneratedMailBody({
            bodyText: authored,
            mailboxId,
            userId: context.userId,
          });
        }
        await input.assertActive();
        input.signal.throwIfAborted();
      };
      if (draft) {
        const draftInput = composeSaveDraftInputSchema.parse(composed);
        return async () => {
          await recordAuthorship();
          const saved = await withMailUpdate(
            async (
              request: Parameters<typeof composeMailOperations.saveDraft>[0]
            ) =>
              await composeMailOperations.saveDraft({
                ...request,
                privateContext: true,
              }),
            "mailbox.changed",
            { trackedByManaged: true }
          )({
            context,
            input: {
              draft: draftInput,
              mailboxId,
            },
          });
          if (!saved.draftId) {
            throw new Error("The mailbox did not confirm the draft.");
          }
          return { draftId: saved.draftId, status: "draft_saved" };
        };
      }
      const envelope = composeMessageInputSchema.parse({
        ...composed,
        headers: [
          {
            name: "Auto-Submitted",
            value: reply ? "auto-replied" : "auto-generated",
          },
          { name: "X-Quieter-Rule-Forwarded", value: "action" },
        ],
        sendOperationId,
      });
      return async () => {
        await recordAuthorship();
        if (outgoing.kind === "schedule_mail") {
          const scheduled = await createScheduledSend({
            mailboxId,
            message: envelope,
            sendAt: outgoing.sendAt,
            timeZone: outgoing.timeZone,
            userId: context.userId,
          });
          if (
            scheduled.status !== "scheduled" ||
            !scheduled.id ||
            Date.parse(scheduled.sendAt) !== Date.parse(outgoing.sendAt)
          ) {
            throw new Error("The mailbox did not confirm the schedule.");
          }
          return {
            id: scheduled.id,
            sendAt: scheduled.sendAt,
            status: "scheduled",
          };
        }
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
      };
    },
    review: {
      ...(outgoing.kind === "schedule_mail" && {
        sendAt: outgoing.sendAt,
        timeZone: outgoing.timeZone,
      }),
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
    ...autonomousSendCapabilities.draft_mail,
    id: "draft_mail",
    prepare: (args) =>
      prepareSend(input, {
        kind: "draft_mail",
        to: input.automation.sendTo,
        ...sendSchema.parse(args),
      }),
    schema: sendSchema,
  },
  {
    ...autonomousSendCapabilities.draft_reply,
    id: "draft_reply",
    prepare: (args) =>
      prepareSend(input, { kind: "draft_reply", ...replySchema.parse(args) }),
    schema: replySchema,
  },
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
    ...autonomousSendCapabilities.schedule_mail,
    id: "schedule_mail",
    prepare: (args) =>
      prepareSend(input, {
        kind: "schedule_mail",
        to: input.automation.sendTo,
        ...scheduleSchema.parse(args),
      }),
    schema: scheduleSchema,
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

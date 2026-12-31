import { autoLabelSettingsSchema } from "@quieter/mail/auto-label";
import {
  composeMessageInputSchema,
  composeSaveDraftInputSchema,
  composeSendDraftInputSchema,
} from "@quieter/mail/compose/schema";
import {
  mailCategorySchema,
  mailListCategorySchema,
} from "@quieter/mail/data-plane";
import { mailboxLabelColorSchema } from "@quieter/mail/mailbox-organization";
import { MAX_CONVERSATION_ROWS_BATCH_SIZE } from "@quieter/mail/messages";
import { mailChangeVersionSchema } from "@quieter/mail/updates";
import { z } from "zod";

const updateLabelsInputSchema = z
  .object({
    addLabelIds: z.array(z.string()).optional(),
    mailboxId: z.string().trim().min(1),
    removeLabelIds: z.array(z.string()).optional(),
  })
  .refine(
    (input) =>
      !["INBOX", "SPAM", "TRASH"].some(
        (labelId) => input.removeLabelIds?.includes(labelId) === true
      ) ||
      ["INBOX", "SPAM", "TRASH"].some(
        (labelId) =>
          input.addLabelIds?.includes(labelId) === true &&
          input.removeLabelIds?.includes(labelId) !== true
      ),
    {
      message: "Choose Inbox, Spam, or Trash when moving messages.",
      path: ["removeLabelIds"],
    }
  );

export const mailInputSchemas = {
  applyChanges: z
    .object({
      command: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("set-read"), read: z.boolean() }),
        z.object({ important: z.boolean(), kind: z.literal("set-importance") }),
        z.object({
          kind: z.literal("set-placement"),
          placement: z.enum(["done", "inbox"]),
        }),
        z.object({
          destination: z.enum(["inbox", "spam", "trash"]),
          kind: z.literal("move"),
        }),
        z.object({ kind: z.literal("delete-permanently") }),
        z
          .object({
            addIds: z.array(z.string()),
            kind: z.literal("set-labels"),
            removeIds: z.array(z.string()),
          })
          .refine(
            (command) =>
              !["INBOX", "SPAM", "TRASH"].some((labelId) =>
                command.removeIds.includes(labelId)
              ) ||
              ["INBOX", "SPAM", "TRASH"].some(
                (labelId) =>
                  command.addIds.includes(labelId) &&
                  !command.removeIds.includes(labelId)
              ),
            {
              message: "Choose Inbox, Spam, or Trash when moving messages.",
              path: ["removeIds"],
            }
          ),
      ]),
      mailboxId: z.string().trim().min(1),
      requestId: z.uuid().optional(),
      targets: z
        .array(
          z.object({
            conversationFolder: z.enum(["active", "spam", "trash"]).optional(),
            messageIds: z.array(z.string().trim().min(1)).max(1000),
            threadId: z.string().trim().min(1),
          })
        )
        .min(1)
        .max(1000)
        .superRefine((targets, context) => {
          if (
            targets.reduce(
              (count, target) => count + target.messageIds.length,
              0
            ) > 1000
          ) {
            context.addIssue({
              code: "custom",
              message: "A mail command can include at most 1,000 messages.",
            });
          }
        }),
    })
    .superRefine((input, context) => {
      if (
        input.command.kind === "set-placement" &&
        (input.mailboxId.length > 255 ||
          input.targets.some(
            (target) =>
              target.threadId.length > 255 ||
              target.messageIds.some((id) => id.length > 255)
          ))
      ) {
        context.addIssue({
          code: "custom",
          message: "This conversation reference is invalid.",
          path: ["targets"],
        });
      }
      if (input.command.kind === "set-placement" && !input.requestId) {
        context.addIssue({
          code: "custom",
          message:
            "This action needs a request identity. Refresh and try again.",
          path: ["requestId"],
        });
      }
      if (
        input.command.kind === "delete-permanently" &&
        input.requestId === undefined &&
        input.targets.some((target) => target.conversationFolder !== undefined)
      ) {
        // Mail can move to Trash between a request and its retry. Only the
        // receipt keeps the retry from deleting that mail as well.
        context.addIssue({
          code: "custom",
          message:
            "This action needs a request identity. Refresh and try again.",
          path: ["requestId"],
        });
      }
      if (
        new Set(input.targets.map((target) => target.threadId)).size !==
        input.targets.length
      ) {
        context.addIssue({
          code: "custom",
          message: "A conversation can appear only once in an action.",
          path: ["targets"],
        });
      }
      if (
        input.targets.some(
          (target) =>
            target.conversationFolder !== undefined &&
            (target.messageIds.length > 0 ||
              (input.command.kind === "delete-permanently" &&
                target.conversationFolder === "active") ||
              (input.command.kind !== "delete-permanently" &&
                input.command.kind !== "set-read" &&
                input.command.kind !== "move"))
        )
      ) {
        context.addIssue({
          code: "custom",
          message:
            "Choose a conversation or specific messages for this action.",
          path: ["targets"],
        });
      }
      if (
        input.command.kind !== "set-importance" &&
        input.targets.some(
          (target) =>
            target.conversationFolder === undefined &&
            target.messageIds.length === 0
        )
      ) {
        context.addIssue({
          code: "custom",
          message: "A mail command must include messages.",
        });
      }
    }),
  createLabel: z.object({
    autoLabel: autoLabelSettingsSchema.nullable().optional(),
    color: mailboxLabelColorSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    mailboxId: z.string().trim().min(1),
    name: z.string().trim().min(1).max(225),
  }),
  deleteDraft: z.object({
    baseRevision: z.string().optional(),
    draftId: z.string(),
    mailboxId: z.string().trim().min(1),
  }),
  deleteLabel: z.object({
    labelId: z.string().trim().min(1),
    mailboxId: z.string().trim().min(1),
  }),
  getAttachment: z.object({
    attachmentId: z.string(),
    fileName: z.string().min(1),
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
    mimeType: z.string().min(1),
    threadId: z.string().optional(),
  }),
  getComposeSendStatus: z.object({
    mailboxId: z.string().trim().min(1),
    sendOperationId: z.string().trim().min(1),
  }),
  getDraft: z.object({
    draftId: z.string().trim().min(1),
    mailboxId: z.string().trim().min(1),
  }),
  getInlineAttachments: z.object({
    attachments: z
      .array(
        z.object({
          attachmentId: z.string().min(1),
          fileName: z.string().min(1),
          mimeType: z.string().min(1),
        })
      )
      .min(1)
      .max(128),
    mailboxId: z.string().trim().min(1),
    messageId: z.string().min(1),
  }),
  getMailCaptureStatus: z.object({
    includeRetainedMessages: z.boolean().optional(),
    mailboxId: z.string().trim().min(1),
  }),
  getMessageDelivery: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string().trim().min(1),
  }),
  getMessageInspector: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  getThread: z.object({
    mailboxId: z.string().trim().min(1),
    prefetch: z.boolean().optional(),
    threadId: z.string(),
  }),
  listConversationRows: z.object({
    conversations: z
      .array(
        z.object({
          anchorMessageId: z.string().trim().min(1).optional(),
          threadId: z.string().trim().min(1),
        })
      )
      .min(1)
      .max(MAX_CONVERSATION_ROWS_BATCH_SIZE),
    mailboxId: z.string().trim().min(1),
  }),
  listLabels: z.object({
    mailboxId: z.string().trim().min(1),
  }),
  listMailboxRowIds: z.object({
    category: mailCategorySchema,
    mailboxId: z.string().trim().min(1),
    maxResults: z.number().int().positive().max(100),
    pageToken: z.string().optional(),
  }),
  listMessageDeliveryStatuses: z.object({
    mailboxId: z.string().trim().min(1),
    messageIds: z.array(z.string().trim().min(1)).max(100),
  }),
  listRecipientSuggestions: z.strictObject({
    mailboxId: z.string().trim().min(1).max(512),
    query: z.string().trim().min(2).max(254).optional(),
  }),
  listThreads: z.object({
    category: mailListCategorySchema,
    correspondentEmail: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email())
      .optional(),
    mailboxId: z.string().trim().min(1),
    maxResults: z.number().int().positive().max(100).optional(),
    pageToken: z.string().optional(),
    query: z.string().optional(),
    scope: z.literal("all_mail").optional(),
  }),
  markMessageAsRead: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  markMessageAsUnread: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  markThreadAsRead: z.object({
    mailboxId: z.string().trim().min(1),
    threadId: z.string(),
  }),
  markThreadAsUnread: z.object({
    mailboxId: z.string().trim().min(1),
    threadId: z.string(),
  }),
  moveMessageToTrash: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  moveThreadToTrash: z.object({
    mailboxId: z.string().trim().min(1),
    threadId: z.string(),
  }),
  saveDraft: z.object({
    draft: composeSaveDraftInputSchema,
    mailboxId: z.string().trim().min(1),
  }),
  sendDraft: z.object({
    draft: composeSendDraftInputSchema,
    mailboxId: z.string().trim().min(1),
  }),
  sendMessage: z.object({
    mailboxId: z.string().trim().min(1),
    message: composeMessageInputSchema,
  }),
  syncMailbox: z.object({
    category: z.enum([
      "inbox",
      "done",
      "important",
      "unread",
      "spam",
      "sent",
      "trash",
    ]),
    mailboxId: z.string().trim().min(1),
    startChangeVersion: mailChangeVersionSchema.optional(),
    startHistoryId: z.string().min(1),
    targetChangeVersion: mailChangeVersionSchema.optional(),
  }),
  unsubscribeFromMessage: z.object({
    expectedRequestHash: z.string().optional(),
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  untrashMessage: z.object({
    mailboxId: z.string().trim().min(1),
    messageId: z.string(),
  }),
  untrashThread: z.object({
    mailboxId: z.string().trim().min(1),
    threadId: z.string(),
  }),
  updateLabel: z.object({
    color: mailboxLabelColorSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    labelId: z.string().trim().min(1),
    mailboxId: z.string().trim().min(1),
    name: z.string().trim().min(1).max(225),
    position: z.number().int().nonnegative().optional(),
    visible: z.boolean().optional(),
  }),
  updateLabelDetails: z.object({
    autoLabel: autoLabelSettingsSchema.nullable().optional(),
    description: z.string().trim().max(2000).nullable(),
    inclusionCriteria: z.string().trim().max(4000).nullable(),
    labelId: z.string().trim().min(1),
    mailboxId: z.string().trim().min(1),
  }),
  updateMessageLabels: updateLabelsInputSchema.safeExtend({
    messageId: z.string(),
  }),
  updateThreadLabels: updateLabelsInputSchema.safeExtend({
    threadId: z.string(),
  }),
};
export type MailInputs = {
  [Key in keyof typeof mailInputSchemas]: z.infer<
    (typeof mailInputSchemas)[Key]
  >;
};

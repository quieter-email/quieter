import { ORPCError } from "@orpc/server";
import { labelOrganizationActionSchema } from "@quieter/mail/mailbox-organization";
import { mailSnoozeApplySchema } from "@quieter/mail/snooze";
import { undoMailChangesInputSchema } from "@quieter/mail/undo";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import { getMailCaptureStatus } from "../mail-capture";
import { withMailUpdate } from "../mail-updates";
import { composeMailOperations } from "../mail/compose";
import { dispatchOrdinaryMail } from "../mail/dispatch";
import { mailInputSchemas } from "../mail/inputs";
import {
  getLabelOrganization,
  updateLabelOrganization,
} from "../mail/label-organization";
import { listLabelSuggestions } from "../mail/label-suggestions";
import { labelsMailOperations } from "../mail/labels";
import { mutationsMailOperations } from "../mail/mutations";
import { queriesMailOperations } from "../mail/queries";
import { listRecipientSuggestions } from "../mail/recipient-suggestions";
import { undoMailChanges } from "../mail/undo-changes";
import { getHeldSend, undoHeldSend } from "../scheduled-send/service";
import { attachSenderPictures } from "../sender-pictures";
import { applyMailSnooze } from "../snooze/service";
import { protectedProcedure } from "./base";
import { bulkMailJobProcedures } from "./mail/bulk-jobs";
import { gmailSenderRuleProcedures } from "./mail/gmail-sender-rules";
import { mailboxProcedures } from "./mail/mailboxes";
import { managedImapRouter } from "./mail/managed-imap";
import { managedOrganizationMailRouter } from "./mail/managed-organization";
import { mailWebhookProcedures } from "./mail/webhooks";

const journaledMessageChanges = {
  trackedByGmail: true,
  trackedByManaged: true,
};
const managedMessageChanges = { trackedByManaged: true };

export const mailRouter = {
  ...gmailSenderRuleProcedures,
  ...mailboxProcedures,
  ...mailWebhookProcedures,
  ...managedImapRouter,
  ...managedOrganizationMailRouter,
  applyChanges: protectedProcedure.input(mailInputSchemas.applyChanges).handler(
    withMailUpdate(mutationsMailOperations.applyChanges, "mailbox.changed", {
      trackedByGmail: ({ command }) => command.kind !== "set-placement",
      trackedByManaged: true,
    })
  ),
  applySnooze: protectedProcedure
    .input(mailSnoozeApplySchema)
    .handler(
      withMailUpdate(applyMailSnooze, "mailbox.changed", managedMessageChanges)
    ),
  bulkJobs: bulkMailJobProcedures,
  createLabel: protectedProcedure
    .input(mailInputSchemas.createLabel)
    .handler(
      withMailUpdate(labelsMailOperations.createLabel, "labels.changed")
    ),
  deleteDraft: protectedProcedure
    .input(mailInputSchemas.deleteDraft)
    .handler(
      withMailUpdate(
        composeMailOperations.deleteDraft,
        "mailbox.changed",
        managedMessageChanges
      )
    ),
  deleteLabel: protectedProcedure
    .input(mailInputSchemas.deleteLabel)
    .handler(
      withMailUpdate(labelsMailOperations.deleteLabel, "labels.changed")
    ),
  getAttachment: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getAttachment)
    .handler(queriesMailOperations.getAttachment),
  getComposeDelivery: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getComposeSendStatus)
    .handler(async ({ context, input }) => {
      const held = await getHeldSend({ ...input, userId: context.userId });
      if (held !== null) {
        return { held, status: "held" as const };
      }
      const direct = await composeMailOperations.getComposeSendStatus({
        context,
        input,
      });
      return {
        status:
          direct.status === "rejected" && direct.definitiveRejection !== true
            ? ("pending" as const)
            : direct.status,
      };
    }),
  getComposeSendStatus: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getComposeSendStatus)
    .handler(composeMailOperations.getClientComposeSendStatus),
  getDraft: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getDraft)
    .handler(queriesMailOperations.getDraft),
  getHeldSend: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getComposeSendStatus)
    .handler(
      async ({ context, input }) =>
        await getHeldSend({ ...input, userId: context.userId })
    ),
  getInlineAttachments: protectedProcedure
    .input(mailInputSchemas.getInlineAttachments)
    .handler(queriesMailOperations.getInlineAttachments),
  getLabelOrganization: protectedProcedure
    .input(mailInputSchemas.listLabels)
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await getLabelOrganization({ ...input, userId: context.userId });
    }),
  getMailCaptureStatus: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getMailCaptureStatus)
    .handler(
      async ({ context, input }) =>
        await getMailCaptureStatus({ ...input, userId: context.userId })
    ),
  getMessageDelivery: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getMessageDelivery)
    .handler(queriesMailOperations.getMessageDelivery),
  getMessageInspector: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getMessageInspector)
    .handler(queriesMailOperations.getMessageInspector),
  getThread: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.getThread)
    .handler(async ({ context, input }) => {
      const result = await queriesMailOperations.getThread({ context, input });
      if (context.mcpUser === undefined) {
        await attachSenderPictures(result.messages);
      }
      return result;
    }),
  listConversationRows: protectedProcedure
    .input(mailInputSchemas.listConversationRows)
    .handler(async ({ context, input }) => {
      const result = await queriesMailOperations.listConversationRows({
        context,
        input,
      });
      if (context.mcpUser === undefined) {
        await attachSenderPictures(
          result.conversations.flatMap(({ row }) => (row ? [row] : []))
        );
      }
      return result;
    }),
  listLabelSuggestions: protectedProcedure
    .input(
      mailInputSchemas.listLabels.extend({
        messageIds: z.array(z.string().trim().min(1).max(512)).min(1).max(100),
      })
    )
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await listLabelSuggestions({ ...input, userId: context.userId });
    }),
  listLabels: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.listLabels)
    .handler(labelsMailOperations.listLabels),
  listMailboxRowIds: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.listMailboxRowIds)
    .handler(queriesMailOperations.listMailboxRowIds),
  listMessageDeliveryStatuses: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.listMessageDeliveryStatuses)
    .handler(queriesMailOperations.listMessageDeliveryStatuses),
  listRecipientSuggestions: protectedProcedure
    .input(mailInputSchemas.listRecipientSuggestions)
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await listRecipientSuggestions({ context, input });
    }),
  listThreads: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.listThreads)
    .handler(async ({ context, input }) => {
      const result = await queriesMailOperations.listThreads({
        context,
        input,
      });
      if (context.mcpUser === undefined) {
        await attachSenderPictures(result.messages);
      }
      return result;
    }),
  markMessageAsRead: protectedProcedure
    .input(mailInputSchemas.markMessageAsRead)
    .handler(
      withMailUpdate(
        mutationsMailOperations.markMessageAsRead,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  markMessageAsUnread: protectedProcedure
    .input(mailInputSchemas.markMessageAsUnread)
    .handler(
      withMailUpdate(
        mutationsMailOperations.markMessageAsUnread,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  markThreadAsRead: protectedProcedure
    .input(mailInputSchemas.markThreadAsRead)
    .handler(
      withMailUpdate(
        mutationsMailOperations.markThreadAsRead,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  markThreadAsUnread: protectedProcedure
    .input(mailInputSchemas.markThreadAsUnread)
    .handler(
      withMailUpdate(
        mutationsMailOperations.markThreadAsUnread,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  moveMessageToTrash: protectedProcedure
    .input(mailInputSchemas.moveMessageToTrash)
    .handler(
      withMailUpdate(
        mutationsMailOperations.moveMessageToTrash,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  moveThreadToTrash: protectedProcedure
    .input(mailInputSchemas.moveThreadToTrash)
    .handler(
      withMailUpdate(
        mutationsMailOperations.moveThreadToTrash,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  previewUnsubscribe: protectedProcedure
    .input(
      mailInputSchemas.unsubscribeFromMessage.omit({
        expectedRequestHash: true,
      })
    )
    .handler(composeMailOperations.previewUnsubscribe),
  pullMailboxChanges: protectedProcedure
    .input(
      mailInputSchemas.syncMailbox.pick({ mailboxId: true }).extend({
        windows: z
          .array(mailInputSchemas.syncMailbox.omit({ mailboxId: true }))
          .min(1)
          .max(7),
      })
    )
    .handler(async ({ context, input }) => {
      const results = await Promise.all(
        input.windows.map(async (window) => {
          try {
            return await queriesMailOperations.syncMailbox({
              context,
              input: { ...window, mailboxId: input.mailboxId },
            });
          } catch (error) {
            if (error instanceof ORPCError && error.status < 500) {
              const serialized: unknown = error.toJSON();
              return { error: serialized };
            }
            if (context.signal?.aborted !== true) {
              reportError(error, { boundary: "mailbox-sync-window" });
            }
            return { error: new ORPCError("INTERNAL_SERVER_ERROR").toJSON() };
          }
        })
      );
      if (context.mcpUser === undefined) {
        await attachSenderPictures(
          results.flatMap((result) =>
            "updatedMessages" in result ? result.updatedMessages : []
          )
        );
      }
      return results;
    }),
  saveDraft: protectedProcedure
    .input(mailInputSchemas.saveDraft)
    .handler(
      withMailUpdate(
        composeMailOperations.saveDraft,
        "mailbox.changed",
        managedMessageChanges
      )
    ),
  sendDraft: protectedProcedure.input(mailInputSchemas.sendDraft).handler(
    async ({ context, input }) =>
      await dispatchOrdinaryMail({
        allowUndoHold:
          context.mcpUser === undefined && context.disableUndoHold !== true,
        context,
        mailboxId: input.mailboxId,
        message: input.draft,
      })
  ),
  sendMessage: protectedProcedure.input(mailInputSchemas.sendMessage).handler(
    async ({ context, input }) =>
      await dispatchOrdinaryMail({
        allowUndoHold:
          context.mcpUser === undefined && context.disableUndoHold !== true,
        context,
        mailboxId: input.mailboxId,
        message: input.message,
      })
  ),
  syncMailbox: protectedProcedure
    .route({ method: "GET" })
    .input(mailInputSchemas.syncMailbox)
    .handler(async ({ context, input }) => {
      const result = await queriesMailOperations.syncMailbox({
        context,
        input,
      });
      if (context.mcpUser === undefined) {
        await attachSenderPictures(result.updatedMessages);
      }
      return result;
    }),
  undoChanges: protectedProcedure
    .input(undoMailChangesInputSchema)
    .handler(
      withMailUpdate(undoMailChanges, "mailbox.changed", managedMessageChanges)
    ),
  undoSend: protectedProcedure
    .input(mailInputSchemas.getComposeSendStatus)
    .handler(
      async ({ context, input }) =>
        await undoHeldSend({ ...input, userId: context.userId })
    ),
  unsubscribeFromMessage: protectedProcedure
    .input(mailInputSchemas.unsubscribeFromMessage)
    .handler(withMailUpdate(composeMailOperations.unsubscribeFromMessage)),
  untrashMessage: protectedProcedure
    .input(mailInputSchemas.untrashMessage)
    .handler(
      withMailUpdate(
        mutationsMailOperations.untrashMessage,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  untrashThread: protectedProcedure
    .input(mailInputSchemas.untrashThread)
    .handler(
      withMailUpdate(
        mutationsMailOperations.untrashThread,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  updateLabel: protectedProcedure
    .input(mailInputSchemas.updateLabel)
    .handler(
      withMailUpdate(labelsMailOperations.updateLabel, "labels.changed")
    ),
  updateLabelDetails: protectedProcedure
    .input(mailInputSchemas.updateLabelDetails)
    .handler(
      withMailUpdate(labelsMailOperations.updateLabelDetails, "labels.changed")
    ),
  updateLabelOrganization: protectedProcedure
    .input(
      mailInputSchemas.listLabels.extend({
        action: labelOrganizationActionSchema,
      })
    )
    .handler(
      withMailUpdate(
        async ({ context, input }) =>
          await updateLabelOrganization(
            { mailboxId: input.mailboxId, userId: context.userId },
            input.action
          ),
        "labels.changed"
      )
    ),
  updateMessageLabels: protectedProcedure
    .input(mailInputSchemas.updateMessageLabels)
    .handler(
      withMailUpdate(
        mutationsMailOperations.updateMessageLabels,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
  updateThreadLabels: protectedProcedure
    .input(mailInputSchemas.updateThreadLabels)
    .handler(
      withMailUpdate(
        mutationsMailOperations.updateThreadLabels,
        "mailbox.changed",
        journaledMessageChanges
      )
    ),
};

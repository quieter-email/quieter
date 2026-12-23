import { os } from "@orpc/server";
import {
  getSessionWithOrganization,
  hasCompletedOnboarding,
} from "@quieter/auth/session";
import { z } from "zod";

import { getRequestHeaders } from "../context";
import type { OrpcContext } from "../context";
import { orpcErrorMap } from "../errors";
import { withProductionMailboxOperation } from "../personal-gmail/admission";

export { mailCategorySchema as mailboxCategorySchema } from "@quieter/mail/data-plane";

export const base = os.errors(orpcErrorMap).$context<OrpcContext>();
export const publicProcedure = base;

export const setupProcedure = base.use(async ({ context, errors, next }) => {
  const actor = context.actionUser ?? context.mcpUser;
  if (actor !== undefined) {
    return await next({
      context: {
        ...context,
        onboardingComplete:
          context.actionUser === undefined ||
          hasCompletedOnboarding(context.actionUser),
        user: actor,
        userId: actor.id,
      },
    });
  }

  const headers = getRequestHeaders(context);
  const sessionStartedAt = performance.now();
  const session = await getSessionWithOrganization(headers);
  context.resHeaders?.append(
    "Server-Timing",
    `session;dur=${(performance.now() - sessionStartedAt).toFixed(1)}`
  );

  if (session?.user === undefined || session.session === undefined) {
    throw errors.UNAUTHORIZED();
  }

  return await next({
    context: {
      ...context,
      onboardingComplete: hasCompletedOnboarding(session.user),
      user: {
        email: session.user.email,
        id: session.user.id,
        name: session.user.name,
      },
      userId: session.user.id,
    },
  });
});

const independentMailboxProcedures = new Set([
  // The response producer holds its own admission until stream cleanup settles.
  "chat.reply",
  "chat.list",
  "chat.get",
  "mail.personalGmailStatus",
  "mail.switchPersonalGmail",
  "mail.personalInboxCompose",
  "mail.personalInboxList",
  "mail.personalInboxThread",
  "mail.personalInboxModify",
  // Disconnect locks ownership in the transaction deleting the credential.
  "mail.disconnectMailbox",
  "mail.getAttachment",
  "mail.getComposeDelivery",
  "mail.getComposeSendStatus",
  "mail.getDraft",
  "mail.getGmailMailboxPreferences",
  "mail.getHeldSend",
  "mail.getInlineAttachments",
  "mail.getLabelOrganization",
  "mail.getMailCaptureStatus",
  "mail.getMailboxVerificationCodeExtraction",
  "mail.getMessageDelivery",
  "mail.getMessageInspector",
  "mail.getThread",
  "mail.listConversationRows",
  "mail.listGmailThreadUsefulDetails",
  "mail.listGmailUsefulDetails",
  "mail.listLabelSuggestions",
  "mail.listLabels",
  "mail.listMailboxRowIds",
  "mail.listMessageDeliveryStatuses",
  "mail.listRecipientSuggestions",
  "mail.listThreads",
  "mail.listVerificationCodes",
  "mail.pullMailboxChanges",
  "mail.syncMailbox",
  "mailAgent.get",
  "mailAgent.history",
  "mailAgent.list",
  "mailAgent.threadResults",
  "reminders.preferences",
  "reminders.dueSummary",
  "reminders.list",
  "scheduledSends.count",
  "scheduledSends.getByOperation",
  "scheduledSends.list",
  "scheduledSends.preview",
  "search.status",
]);

export const protectedProcedure = setupProcedure.use(
  async ({ context, errors, next, path }, input) => {
    if (!context.onboardingComplete) {
      throw errors.FORBIDDEN({
        message: "Finish setting up your account first.",
      });
    }
    const name = path.join(".");
    if (
      input !== null &&
      typeof input === "object" &&
      "mailboxId" in input &&
      typeof input.mailboxId === "string" &&
      !independentMailboxProcedures.has(name)
    ) {
      return await withProductionMailboxOperation(
        input.mailboxId.trim(),
        async () => await next(),
        context.userId,
        name
      );
    }
    return await next();
  }
);

export const browserSessionProcedure = protectedProcedure.use(
  async ({ context, errors, next }) => {
    if (context.mcpUser !== undefined || context.actionUser !== undefined) {
      throw errors.FORBIDDEN({
        message: "Open Settings to review this change.",
      });
    }
    return await next();
  }
);

export const mailboxIdSchema = z.string().trim().min(1);
export const mailboxSwitcherOrderSchema = z.object({
  groupIds: z.array(z.string().trim().min(1)),
  mailboxIdsByGroupId: z.record(
    z.string().trim().min(1),
    z.array(z.string().trim().min(1))
  ),
});

import { os } from "@orpc/server";
import {
  getSessionWithOrganization,
  hasCompletedOnboarding,
} from "@quieter/auth/session";
import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

import { getRequestHeaders } from "../context";
import type { OrpcContext } from "../context";
import { orpcErrorMap } from "../errors";

export { mailCategorySchema as mailboxCategorySchema } from "@quieter/mail/data-plane";

export const base = os.errors(orpcErrorMap).$context<OrpcContext>();
export const publicProcedure = base;

// Enforce the private installation's service boundaries even for clients
// that predate the UI flags. Reads used by shared settings stay available.
const unavailableOnPrivateWeb = new Set([
  "billing.confirmTopUp",
  "billing.createCheckout",
  "billing.createCreditsCheckout",
  "billing.createPortal",
  "billing.resumeAccountBilling",
  "billing.syncCheckout",
  "billing.takeOverBilling",
  "billing.updateAutoTopUp",
  "billing.updateIncomingMailLimit",
  "mail.setMailWebhook",
  "mail.testMailWebhook",
  "mail.moveTeamEnvironment",
  "mail.setGmailAutoLabeling",
  "mail.setGmailUsefulDetails",
  "mail.setGmailUsefulDetailFeedback",
  "profilePictures.set",
  "reminders.create",
  "reminders.change",
  "reminders.acceptSuggestion",
  "reminders.updatePreferences",
]);
const unavailableServices = new Set([
  "ai",
  "agentInboxes",
  "chat",
  "connectors",
  "mailAgent",
]);
const requiresManagedMail = new Set([
  "mail.changeManagedMailboxAccess",
  "mail.createManagedMailbox",
  "mail.createManagedMailboxForApiMessage",
  "mail.createManagedImapCredential",
  "mail.deleteManagedMailbox",
  "mail.revokeManagedImapCredential",
  "mail.rotateManagedImapCredential",
  "mail.setManagedImapEnabled",
  "mail.setManagedMailboxPreference",
  "mail.updateManagedMailbox",
  "organization.sendTestEmail",
  "organization.setMailTrackingSettings",
]);

export const setupProcedure = base.use(
  async ({ context, errors, next, path }) => {
    if (
      serverEnv.QUIETER_SELF_HOSTED === true &&
      (unavailableServices.has(path[0] ?? "") ||
        unavailableOnPrivateWeb.has(path.join(".")) ||
        (serverEnv.QUIETER_SELF_HOST_MANAGED !== true &&
          (path[0] === "mailDomains" ||
            requiresManagedMail.has(path.join(".")))))
    ) {
      throw errors.FORBIDDEN({
        message: "This feature is unavailable on this installation.",
      });
    }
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
  }
);

export const protectedProcedure = setupProcedure.use(
  async ({ context, errors, next }) => {
    if (!context.onboardingComplete) {
      throw errors.FORBIDDEN({
        message: "Finish setting up your account first.",
      });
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

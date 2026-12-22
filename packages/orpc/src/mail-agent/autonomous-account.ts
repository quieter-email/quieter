import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import { hasDeploymentAccess } from "@quieter/auth/deployment-access";
import { mcpAuthBaseUrl } from "@quieter/auth/mcp";
import type { McpAccess } from "@quieter/auth/mcp";
import { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

import {
  getAccountActionCatalog,
  getAccountActionInput,
  permitsAccountActionInput,
  createAccountActionRunner,
} from "../account-actions/account";
import type { orpcActions } from "../account-actions/catalog";
import type { AccountChange, ActionResult } from "../account-actions/contracts";
import {
  getCalendarEventForUser,
  listCalendarsForUser,
} from "../calendar/service";
import { getReminder } from "../reminders/service";
import { getScheduledSendSummary } from "../scheduled-send/service";
import { autonomousMailCapabilities } from "./autonomous-mail";
import {
  autonomousSendCapabilities,
  getInstructionRecipients,
} from "./autonomous-send";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import { agentDigest, agentOperationId } from "./catalog";

type Automation = NonNullable<ActionSpecification["automation"]>;

type AccountActions = typeof orpcActions;
type AccountActionName = {
  [D in keyof AccountActions]: `${D}.${keyof AccountActions[D] & string}`;
}[keyof AccountActions];

const unattendedActions = new Set<string>([
  "ai.interpretSearchQuery",
  "ai.suggestReply",
  "calendar.colors",
  "calendar.create",
  "calendar.event",
  "calendar.respond",
  "calendar.update",
  "calendar.updateColor",
  "correspondentHistory.list",
  "correspondentHistory.openSource",
  "mail.getAttachment",
  "mail.getComposeSendStatus",
  "mail.getDraft",
  "mail.getHeldSend",
  "mail.getMailCaptureStatus",
  "mail.getManagedRuleBackfill",
  "mail.getMessageDelivery",
  "mail.getMessageInspector",
  "mail.listGmailThreadUsefulDetails",
  "mail.listGmailUnreadCounts",
  "mail.listGmailUsefulDetails",
  "mail.listMailboxes",
  "mail.listManagedLabelCounts",
  "mail.listManagedRules",
  "mail.listMessageDeliveryStatuses",
  "mail.previewManagedRule",
  "mail.previewUnsubscribe",
  "mail.dismissGmailUsefulDetail",
  "mail.markMessageAsRead",
  "mail.markMessageAsUnread",
  "mail.markThreadAsRead",
  "mail.markThreadAsUnread",
  "mail.reorderManagedLabels",
  "mail.setGmailUsefulDetailFeedback",
  "mail.unsubscribeFromMessage",
  "mail.untrashMessage",
  "mail.untrashThread",
  "mail.updateLabel",
  "mailAgent.get",
  "mailAgent.list",
  "mailAgent.threadResults",
  "mailSnippets.create",
  "mailSnippets.list",
  "mailSnippets.update",
  "organization.getMailDeliveryMetrics",
  "organization.getMailTrackingSettings",
  "organization.listMailRecipientSuppressions",
  "organization.listMailSuppressionAudit",
  "organizationMailUsage.overview",
  "reminders.acceptSuggestion",
  "reminders.change",
  "reminders.create",
  "reminders.dismissSuggestion",
  "reminders.get",
  "reminders.list",
  "reminders.preferences",
  "reminders.suggestion",
  "scheduledSends.cancel",
  "scheduledSends.getByOperation",
  "scheduledSends.list",
  "scheduledSends.reschedule",
  "search.history",
  "search.status",
] satisfies AccountActionName[]);

export const getAutonomousAccountActions = (
  calendarIds: string[],
  access?: McpAccess,
  organizationId?: string | null
) => {
  const actions = new Map<
    string,
    {
      action: string;
      description: string;
      effect: "read" | "write" | "send";
      connectionId?: string;
    }
  >();
  for (const [action, entry] of getAccountActionCatalog(access)) {
    const { policy, domain, description } = entry;
    if (
      !unattendedActions.has(action) ||
      ((domain === "organization" || domain === "organizationMailUsage") &&
        (!organizationId || (access && access.mailboxes.kind !== "all"))) ||
      (action === "ai.suggestReply" &&
        access &&
        access.mailboxes.kind !== "all") ||
      (policy !== "read" &&
        policy !== "write" &&
        action !== "mail.unsubscribeFromMessage")
    ) {
      continue;
    }
    const effect = policy === "read" || policy === "write" ? policy : "send";
    const name = `quieter_${action
      .replace(".", "_")
      .replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)}`;
    if (domain === "calendar") {
      for (const connectionId of calendarIds) {
        const id = `${name}_${agentDigest(connectionId).slice(0, 16)}`;
        const details =
          action === "calendar.create"
            ? " Use this for guests, recurrence or meeting links. Guest addresses must be in the saved instruction."
            : "";
        actions.set(id, {
          action,
          connectionId,
          description: `${description}${details} List calendars first. Account @[connection:${connectionId}].`,
          effect,
        });
      }
    } else {
      actions.set(name, { action, description, effect });
    }
  }
  return actions;
};

export const getAccountToolSchema = async (action: string) => {
  const input = await getAccountActionInput(action);
  const schema = z.fromJSONSchema(input);
  if (!(schema instanceof z.ZodObject)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This action requires an interactive session.",
    });
  }
  return { digest: agentDigest({ action, input }), schema };
};

const verifyCalendarChange = async (
  input: AutonomousContext,
  args: Record<string, unknown>,
  connectionId: string
) => {
  const { calendars } = await listCalendarsForUser({
    connectionId,
    signal: input.signal,
    userId: input.context.userId,
  });
  const candidates = calendars.filter(
    (calendar) =>
      calendar.calendarId === args.calendarId ||
      ((args.calendarId === "primary" || args.calendarId === undefined) &&
        calendar.primary)
  );
  const [calendar] = candidates;
  if (
    calendar === undefined ||
    candidates.length !== 1 ||
    (!calendar.primary &&
      !input.instruction.includes(calendar.calendarId) &&
      !(
        input.instruction.toLowerCase().includes(calendar.name.toLowerCase()) &&
        calendars.filter(
          (other) => other.name.toLowerCase() === calendar.name.toLowerCase()
        ).length === 1
      ))
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Name the destination calendar in the action.",
    });
  }
  args.calendarId = calendar.calendarId;
  const event = z
    .object({
      attendees: z.array(z.object({ email: z.email() })).optional(),
      visibility: z.enum(["private", "default", "public"]).optional(),
    })
    .parse(args.event ?? args.changes ?? {});
  if (event.visibility === "public") {
    throw new ORPCError("FORBIDDEN", {
      message: "Actions cannot make events public.",
    });
  }
  const addresses = getInstructionRecipients(input.instruction);
  if (
    event.attendees?.some(
      ({ email }) => !addresses.includes(email.toLowerCase())
    ) === true
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "List every guest address in the saved action.",
    });
  }
  const target = { calendarName: calendar.name };
  if (typeof args.eventId !== "string") {
    return target;
  }
  const existing = await getCalendarEventForUser({
    calendarId: calendar.calendarId,
    connectionId,
    eventId: args.eventId,
    signal: input.signal,
    userId: input.context.userId,
  });
  if (existing.visibility === "private" && event.visibility === "default") {
    throw new ORPCError("FORBIDDEN", {
      message: "Actions cannot make private events more visible.",
    });
  }
  if (existing.version !== args.version) {
    throw new ORPCError("CONFLICT", {
      message: "The event changed. Check its current details first.",
    });
  }
  return {
    ...target,
    existingEvent: {
      attendees: existing.attendees.map((guest) => guest.email),
      organizer: existing.organizer,
      time: existing.time,
      title: existing.title,
      visibility: existing.visibility,
    },
  };
};

// Apply the same limits when planning a new Action and re-enabling a saved one.
export const permitsAutomationTool = (
  access: McpAccess,
  id: string,
  effect: AutonomousTool["effect"]
) => {
  if (!access.features) {
    return true;
  }
  if (
    id.startsWith("calendar_") ||
    id.startsWith("quieter_calendar_") ||
    id === "list_calendar_availability"
  ) {
    return (
      access.features.calendar === "manage" ||
      (access.features.calendar === "read" && effect === "read")
    );
  }
  if (access.level !== "mail" && access.permissions.manage) {
    return true;
  }
  if (id === "create_reminder" || id === "list_reminders") {
    return false;
  }
  return (
    Object.hasOwn(autonomousMailCapabilities, id) ||
    Object.hasOwn(autonomousSendCapabilities, id)
  );
};

export const getActionPermissions = (
  access?: McpAccess
): {
  canManage: boolean;
  canRetry: boolean;
  canRetryReviewed: boolean;
} => {
  const catalog = access ? getAccountActionCatalog(access) : undefined;
  const canRetry = catalog?.has("mailAgent.retry") ?? true;
  return {
    canManage: catalog?.has("mailAgent.update") ?? true,
    canRetry,
    canRetryReviewed: canRetry && (catalog?.has("mailAgent.run") ?? true),
  };
};

export const assertAutomationScope = async (
  automation: Automation,
  access: McpAccess,
  mailboxId: string
) => {
  const available = getAutonomousAccountActions(
    automation.connectionIds,
    access,
    automation.organizationId
  );
  const denied = new ORPCError("FORBIDDEN", {
    message: "This app does not have permission for the saved action.",
  });
  if (
    access.mailboxes.kind !== "all" &&
    (automation.connectionIds.length > 0 ||
      automation.tools.some(
        ({ id }) =>
          id === "read_personal_context" || id.startsWith("transactional_")
      ))
  ) {
    throw denied;
  }
  for (const grant of automation.tools) {
    if (!permitsAutomationTool(access, grant.id, grant.effect)) {
      throw denied;
    }
    if (!grant.id.startsWith("quieter_")) {
      continue;
    }
    const entry = available.get(grant.id);
    if (!entry || entry.effect !== grant.effect) {
      throw denied;
    }
    if (access.mailboxes.kind !== "all") {
      const { schema } = await getAccountToolSchema(entry.action);
      if (
        !permitsAccountActionInput(
          access,
          entry.action,
          "mailboxId" in schema.shape ? { mailboxId } : {}
        )
      ) {
        throw denied;
      }
    }
  }
};

const unwrapAccountResult = (result: ActionResult) => {
  if (!result.structuredContent || result.isError === true) {
    throw new ORPCError("BAD_REQUEST", {
      message: result.content[0]?.text ?? "This action is unavailable.",
    });
  }
  return result.structuredContent.result;
};

export const createAutonomousAccountTools = async (
  input: AutonomousContext & { automation: Automation },
  calendarIds: string[]
): Promise<AutonomousTool[]> => {
  const grants = input.automation.tools.filter(({ id }) =>
    id.startsWith("quieter_")
  );
  if (!grants.length) {
    return [];
  }
  const [actor] = await db
    .select({
      email: user.email,
      id: user.id,
      name: user.name,
      onboardingCompletedAt: user.onboardingCompletedAt,
      termsAcceptedAt: user.termsAcceptedAt,
    })
    .from(user)
    .where(eq(user.id, input.context.userId))
    .limit(1);
  if (
    !actor?.onboardingCompletedAt ||
    !actor.termsAcceptedAt ||
    !(await hasDeploymentAccess(actor.id))
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "This account is unavailable.",
    });
  }
  const catalog = getAutonomousAccountActions(
    calendarIds,
    undefined,
    input.organizationId
  );
  const tools: AutonomousTool[] = [];
  for (const grant of grants) {
    const entry = catalog.get(grant.id);
    if (!entry || entry.effect !== grant.effect) {
      continue;
    }
    const { action, connectionId, effect } = entry;
    const { digest, schema } = await getAccountToolSchema(action);
    if (digest !== grant.schemaDigest) {
      continue;
    }
    const scope: Record<string, string> = {};
    const fields = schema.shape;
    if ("mailboxId" in fields) {
      scope.mailboxId = input.mailboxId;
    }
    if ("organizationId" in fields && input.organizationId) {
      scope.organizationId = input.organizationId;
    }
    if (connectionId) {
      scope.connectionId = connectionId;
    }
    if ("messageId" in fields && effect !== "read") {
      scope.messageId = input.message.id;
    }
    if ("threadId" in fields && effect !== "read") {
      scope.threadId = input.threadId;
    }
    for (const field of ["requestId", "operationId"]) {
      if (field in fields) {
        scope[field] = agentOperationId(
          agentDigest({ action, runId: input.runId }),
          4
        );
      }
    }
    const scheduledChange =
      action === "scheduledSends.cancel" ||
      action === "scheduledSends.reschedule";
    const modelSchema = z.strictObject(
      Object.fromEntries(
        Object.entries(fields).filter(
          ([field]) =>
            !Object.hasOwn(scope, field) &&
            field !== "expectedRequestHash" &&
            !(scheduledChange && field === "expectedUpdatedAt")
        )
      )
    );
    tools.push({
      ...grant,
      description: entry.description,
      prepare: async (args) => {
        const request: Record<string, unknown> = { ...args, ...scope };
        if (
          "organizationId" in request &&
          request.organizationId !== input.organizationId
        ) {
          throw new ORPCError("FORBIDDEN", {
            message: "This action cannot switch teams.",
          });
        }
        const calendar =
          connectionId && effect !== "read"
            ? await verifyCalendarChange(input, request, connectionId)
            : undefined;
        const loadTarget = async () => {
          const owner = { mailboxId: input.mailboxId, userId: actor.id };
          if (action === "reminders.change") {
            return await getReminder({
              ...owner,
              reminderId: z.uuid().parse(request.reminderId),
            });
          }
          if (scheduledChange) {
            return await getScheduledSendSummary(
              {
                ...owner,
                id: z.uuid().parse(request.id),
              },
              action === "scheduledSends.reschedule"
                ? z.string().parse(request.sendAt)
                : undefined
            );
          }
          return null;
        };
        const target = await loadTarget();
        if (scheduledChange && target !== null) {
          request.expectedUpdatedAt = target.updatedAt;
        }
        let preview: AccountChange | undefined;
        let dispatch: (() => Promise<ActionResult>) | undefined;
        const run = createAccountActionRunner({
          account: { id: actor.id },
          confirmChange: (change) => {
            if (change.action !== action || change.effect !== effect) {
              throw new ORPCError("FORBIDDEN", {
                message: "The action changed while it was running.",
              });
            }
            preview = change;
            return null;
          },
          context: {
            actionUser: actor,
            db,
            headers: new Headers(),
            mcpAccess:
              action === "mail.listMailboxes" ||
              action === "mail.listGmailUnreadCounts"
                ? {
                    mailboxes: { ids: [input.mailboxId], kind: "selected" },
                    permissions: {
                      billing: false,
                      delete: false,
                      manage: false,
                      send: false,
                    },
                  }
                : undefined,
            signal: input.signal,
          },
          deferChange: (execute) => {
            dispatch = execute;
            return { content: [], structuredContent: {} };
          },
          webOrigin: mcpAuthBaseUrl(),
        });
        const argsForAction = { action, input: request };
        if (effect === "read") {
          return {
            execute: async () => {
              await input.assertActive();
              return unwrapAccountResult(
                await run("quieter_read", argsForAction)
              );
            },
            review: { action, input: request },
          };
        }
        await input.assertActive();
        unwrapAccountResult(await run("quieter_change", argsForAction));
        const execute = dispatch;
        if (!preview || !execute) {
          throw new Error("Missing action preview.");
        }
        const review = { action, calendar, change: preview, target };
        const digestBeforeReview = agentDigest(review);
        return {
          preflight: async () => {
            if (
              agentDigest(review) !== digestBeforeReview ||
              (target !== null &&
                agentDigest(target) !== agentDigest(await loadTarget()))
            ) {
              throw new ORPCError("CONFLICT", {
                message: "The action changed after the safety check.",
              });
            }
            return async () => unwrapAccountResult(await execute());
          },
          review,
        };
      },
      schema: modelSchema,
    });
  }
  return tools;
};

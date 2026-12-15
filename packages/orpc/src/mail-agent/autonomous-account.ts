import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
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
  registerAccountActionTools,
} from "../account-actions/account";
import type { AccountChange, ActionResult } from "../account-actions/contracts";
import {
  getCalendarEventForUser,
  listCalendarsForUser,
} from "../calendar/service";
import { getReminder } from "../reminders/service";
import { getScheduledSendSummary } from "../scheduled-send/service";
import { getInstructionRecipients } from "./autonomous-send";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import { agentDigest } from "./catalog";

type Automation = NonNullable<ActionSpecification["automation"]>;

const interactiveOnly = new Set([
  "ai.exportMemory",
  "ai.interactMemory",
  "ai.memories",
  "ai.updateLearningGuidance",
  "billing.createCheckout",
  "billing.createPortal",
  "chat.reply",
  "connectors.startConnection",
  "mail.changeManagedMailboxAccess",
  "mail.createUpdateConnection",
  "mail.listVerificationCodes",
  "mail.moveGmailMailbox",
  "mail.startGmailConnection",
  "mail.updateMailboxSwitcherOrder",
  "mailDomains.setCatchAll",
  "mailDomains.startDomainConnect",
  "mailDomains.updateMode",
  "mail.createManagedMailbox",
  "mail.createManagedMailboxForApiMessage",
  "mail.updateManagedMailbox",
  "operations.overview",
  "scheduledSends.recoverAttempt",
  "organization.updateDivision",
  "onboarding.complete",
  "operations.setWaitlistOpen",
  "organization.setDivisionMember",
  "team.accept_invitation",
  "team.invite_member",
  "team.update_member_role",
]);

const dedicatedTools = new Set([
  "calendar.calendars",
  "calendar.events",
  "mail.createLabel",
  "mail.getThread",
  "mail.listLabels",
  "mail.listThreads",
  "mail.saveDraft",
  "organization.suppressMailRecipient",
]);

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
      interactiveOnly.has(action) ||
      (!organizationId &&
        [
          "organization",
          "organizationMailUsage",
          "mailDomains",
          "agentInboxes",
          "team",
        ].includes(domain) &&
        !["team.list", "team.list_my_invitations", "team.create"].includes(
          action
        )) ||
      dedicatedTools.has(action) ||
      (domain === "mailAgent" && policy !== "read") ||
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
    if (domain === "calendar" && action !== "calendar.accounts") {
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
  if (!actor?.onboardingCompletedAt || !actor.termsAcceptedAt) {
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
        const hash = agentDigest({ action, runId: input.runId });
        scope[field] =
          `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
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
            return await getScheduledSendSummary({
              ...owner,
              id: z.uuid().parse(request.id),
            });
          }
          return null;
        };
        const target = await loadTarget();
        if (scheduledChange && target !== null) {
          request.expectedUpdatedAt = target.updatedAt;
        }
        let preview: AccountChange | undefined;
        const invoke = async (approved?: AccountChange) => {
          const handlers = new Map<string, () => Promise<ActionResult>>();
          registerAccountActionTools(
            {
              registerTool: (name, config, handler) => {
                if (
                  name ===
                  (effect === "read" ? "quieter_read" : "quieter_change")
                ) {
                  handlers.set(
                    name,
                    async () =>
                      await handler(
                        config.inputSchema.parse({ action, input: request })
                      )
                  );
                }
              },
            },
            {
              account: { id: actor.id },
              confirmChange: async (change) => {
                if (change.action !== action || change.effect !== effect) {
                  throw new ORPCError("FORBIDDEN", {
                    message: "The action changed while it was running.",
                  });
                }
                if (!approved) {
                  preview = change;
                  return { content: [], structuredContent: {} };
                }
                if (
                  agentDigest(change) !== agentDigest(approved) ||
                  (target !== null &&
                    agentDigest(target) !== agentDigest(await loadTarget()))
                ) {
                  throw new ORPCError("CONFLICT", {
                    message: "The action changed after the safety check.",
                  });
                }
                await input.assertActive();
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
              webOrigin: mcpAuthBaseUrl(),
            }
          );
          await input.assertActive();
          const call = handlers.get(
            effect === "read" ? "quieter_read" : "quieter_change"
          );
          const result = await call?.();
          if (!result?.structuredContent || result.isError === true) {
            throw new ORPCError("BAD_REQUEST", {
              message:
                result?.content[0]?.text ?? "This action is unavailable.",
            });
          }
          return result.structuredContent.result;
        };
        if (effect === "read") {
          return {
            execute: async () => await invoke(),
            review: { action, input: request },
          };
        }
        await invoke();
        const change = preview;
        if (!change) {
          throw new Error("Missing action preview.");
        }
        return {
          execute: async () => await invoke(change),
          review: { action, calendar, change, target },
        };
      },
      schema: modelSchema,
    });
  }
  return tools;
};

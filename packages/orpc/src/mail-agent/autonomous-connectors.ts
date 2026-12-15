import { ORPCError } from "@orpc/server";
import { z } from "zod";

import {
  createCalendarEventForUser,
  listCalendarEventsForUser,
  listCalendarsForUser,
} from "../calendar/service";
import { runLinearMcpToolCallsForUser } from "../connectors/linear-mcp";
import type { LinearMcpScope } from "../connectors/linear-mcp";
import { callRegisteredConnectorTool } from "../connectors/tool-registry";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import {
  agentDigest,
  calendarEventSchema,
  calendarLookupSchema,
  getAgentAccounts,
  loadAgentCatalog,
  resolveMentionedConnectionIds,
} from "./catalog";
import { connectorMentionPattern } from "./contracts";

const serviceNames = [
  ["clickup", /\bclickup\b/iu],
  ["linear", /\blinear\b/iu],
  ["notion", /\bnotion\b/iu],
  ["todoist", /\btodoist\b/iu],
  ["microsoft_onedrive", /\bone\s?drive\b/iu],
  ["microsoft_calendar", /\b(?:outlook|microsoft) calendar\b/iu],
  ["google_calendar", /\bgoogle calendar\b/iu],
] as const;

export const resolveAutonomousConnections = async (input: {
  instruction: string;
  userId: string;
}) => {
  const ids = new Set(resolveMentionedConnectionIds(input.instruction));
  const text = input.instruction
    .replaceAll(connectorMentionPattern, " ")
    .replaceAll(/(?:https?:\/\/|\S+@)\S+/giu, " ");
  const services = serviceNames
    .filter(([, pattern]) => pattern.test(text))
    .map(([provider]) => provider);
  const anyCalendar =
    /\bcalendar\b/iu.test(text) &&
    !services.some((service) => service.endsWith("_calendar"));
  if (!ids.size && !services.length && !anyCalendar) {
    return [];
  }
  const available = await getAgentAccounts(input.userId);
  const accounts = available.filter(
    (account) => account.status === "connected"
  );
  const unavailable = new ORPCError("BAD_REQUEST", {
    message:
      "Connect the account named in this action or choose another account.",
  });
  for (const id of ids) {
    if (!accounts.some((account) => account.connectionId === id)) {
      throw unavailable;
    }
  }
  for (const service of anyCalendar ? [...services, "calendar"] : services) {
    const matches = accounts.filter(({ provider }) =>
      service === "calendar"
        ? provider.endsWith("_calendar")
        : provider === service
    );
    if (matches.length === 1) {
      ids.add(matches[0].connectionId);
    }
  }
  return [...ids].toSorted();
};

type ConnectorScope = {
  connectionIds: string[];
  userId: string;
  linearScope?: LinearMcpScope;
  signal?: AbortSignal;
};

const loadConnectorBindings = async (scope: ConnectorScope) => {
  const catalog = await loadAgentCatalog({
    ...scope,
    refreshLinearTools: true,
  });
  return catalog.flatMap((tool) => {
    const { provider, connectionId } = tool;
    if (!provider || !connectionId || tool.scope !== "connector") {
      return [];
    }
    const rawSchema = z.fromJSONSchema(
      z.record(z.string(), z.unknown()).parse(tool.inputSchema)
    );
    if (!(rawSchema instanceof z.ZodObject)) {
      return [];
    }
    const schema =
      tool.toolId === "todoist.create_task"
        ? rawSchema.safeExtend({ projectId: z.string().min(1).max(128) })
        : rawSchema;
    const digest = agentDigest({
      connectionId,
      effect: tool.operation,
      provider,
      schema: tool.inputSchema,
      tool: tool.toolId,
    });
    const id = `${tool.toolId.replaceAll(".", "_")}_${digest.slice(0, 20)}`;
    const summary =
      provider === "linear" ? `Linear ${tool.label}.` : tool.description;
    let description =
      scope.connectionIds.length > 1
        ? `${summary} Account @[connection:${connectionId}].`
        : summary;
    if (tool.operation === "write") {
      if (tool.toolId === "calendar.create_event") {
        description +=
          " Always list calendars first. No public or recurring events.";
      } else {
        if (tool.toolId === "todoist.create_task") {
          description +=
            " A project is required. List projects to resolve a project name.";
        }
        description +=
          " Use exact destination IDs in the instruction or look up the named destination first.";
      }
    }
    return [{ connectionId, description, id, provider, schema, tool }];
  });
};

export const loadAutonomousConnectorCapabilities = async (
  input: ConnectorScope
) => {
  const bindings = await loadConnectorBindings(input);
  return Object.fromEntries(
    bindings.map(({ connectionId, id, description, tool }) => [
      id,
      { connectionId, description, effect: tool.operation },
    ])
  );
};

const requiredDestinations = new Map([
  ["calendar.create_event", ["calendarId"]],
  ["clickup.create_task", ["listId"]],
  ["clickup.update_task", ["taskId"]],
  ["linear.create_comment", ["issueId"]],
  ["linear.create_issue", ["team", "teamId"]],
  ["linear.save_comment", ["id", "issueId"]],
  ["linear.save_issue", ["id", "team", "teamId"]],
  ["linear.update_issue", ["id", "issueId"]],
  ["notion.notion_append_blocks", ["blockId"]],
  ["notion.notion_create_page", ["parentPageId"]],
  ["todoist.create_task", ["projectId"]],
  ["todoist.update_task", ["taskId"]],
]);

const destinationLists = new Map([
  [
    "notion.notion_search",
    { fields: ["parentPageId", "blockId"], key: "results" },
  ],
  ["todoist.list_projects", { fields: ["projectId"], key: "projects" }],
  ["todoist.list_tasks", { fields: ["taskId"], key: "tasks" }],
  ["clickup.list_lists", { fields: ["listId"], key: "lists" }],
  ["clickup.list_tasks", { fields: ["taskId"], key: "tasks" }],
  ["calendar.list_calendars", { fields: ["calendarId"], key: "calendars" }],
]);

const namesTarget = (instruction: string, value: string) => {
  const name = value.trim();
  if (!name) {
    return false;
  }
  for (
    let index = instruction.indexOf(name);
    index >= 0;
    index = instruction.indexOf(name, index + 1)
  ) {
    const adjacent =
      (instruction[index - 1] ?? "") + (instruction[index + name.length] ?? "");
    if (!/[\p{L}\p{N}_-]/u.test(adjacent)) {
      return true;
    }
  }
  return false;
};

type Destination = { name: string; primary: boolean };
const destinationSchema = z.object({
  calendarId: z.string().optional(),
  content: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  primary: z.boolean().optional(),
  title: z.string().optional(),
});

export const createAutonomousConnectorTools = async (
  input: AutonomousContext & {
    connectionIds: string[];
    linearScope: LinearMcpScope;
  }
): Promise<AutonomousTool[]> => {
  const {
    connectionIds,
    linearScope,
    signal,
    context: { userId },
  } = input;
  const bindings = await loadConnectorBindings({
    connectionIds,
    linearScope,
    signal,
    userId,
  });
  const destinations = new Map<string, Map<string, Destination>>();
  const instruction = input.instruction.toLowerCase();
  return bindings.map(
    ({ connectionId, description, id, provider, schema, tool }) => ({
      description,
      effect: tool.operation,
      id,
      prepare(proposed) {
        const args = { ...proposed };
        const account = { connectionId, signal, userId };
        const targetNames: Record<string, string> = {};
        if (tool.operation === "write") {
          const required = requiredDestinations.get(tool.toolId);
          if (
            !required ||
            !required.some(
              (key) =>
                typeof args[key] === "string" && args[key].trim().length > 0
            )
          ) {
            throw new ORPCError("FORBIDDEN", {
              message:
                "Choose an exact destination for this change in the action.",
            });
          }
          for (const [field, value] of Object.entries(args)) {
            if (
              field === "connectionId" ||
              !/^(?:id|team|project|.+Id)$/u.test(field)
            ) {
              continue;
            }
            if (typeof value !== "string" || !value.trim()) {
              throw new ORPCError("FORBIDDEN", {
                message: "This change needs an exact destination.",
              });
            }
            const primaryAlias = field === "calendarId" && value === "primary";
            if (!primaryAlias && namesTarget(input.instruction, value)) {
              continue;
            }
            const candidates = destinations.get(
              JSON.stringify([connectionId, field])
            );
            const rows = [...(candidates?.entries() ?? [])];
            const primary = rows.filter(([, item]) => item.primary);
            const selectedId =
              primaryAlias && primary.length === 1 ? primary[0][0] : value;
            const selected = candidates?.get(selectedId);
            if (
              !selected ||
              rows.some(
                ([, item]) =>
                  item !== selected &&
                  item.name.toLowerCase() === selected.name.toLowerCase()
              ) ||
              (primaryAlias && primary.length !== 1) ||
              (!namesTarget(instruction, selected.name.toLowerCase()) &&
                !(selected.primary && primary.length === 1))
            ) {
              throw new ORPCError("FORBIDDEN", {
                message:
                  "Name a unique destination in the action or specify its exact ID.",
              });
            }
            args[field] = selectedId;
            targetNames[field] = selected.name;
          }
          if (
            provider === "linear" &&
            Object.keys(args).some(
              (field) =>
                ![
                  "body",
                  "description",
                  "id",
                  "issueId",
                  "project",
                  "projectId",
                  "team",
                  "teamId",
                  "title",
                ].includes(field)
            )
          ) {
            throw new ORPCError("FORBIDDEN", {
              message: "This action can change issue text and comments only.",
            });
          }
        }
        const calendar =
          tool.toolId === "calendar.create_event"
            ? calendarEventSchema.parse({ ...args, connectionId })
            : null;
        if (
          calendar &&
          (calendar.event.visibility === "public" ||
            calendar.event.recurrence.length)
        ) {
          throw new ORPCError("FORBIDDEN", {
            message: "Actions cannot create public or recurring events.",
          });
        }
        const operation = agentDigest({ id, runId: input.runId });
        const operationId = `${operation.slice(0, 8)}-${operation.slice(8, 12)}-8${operation.slice(13, 16)}-a${operation.slice(17, 20)}-${operation.slice(20, 32)}`;
        return {
          execute: async () => {
            if (provider === "linear" && tool.operation === "write") {
              const live = await loadConnectorBindings({
                connectionIds: [connectionId],
                linearScope,
                signal,
                userId,
              });
              if (!live.some((binding) => binding.id === id)) {
                throw new ORPCError("CONFLICT", {
                  message:
                    "The connected action changed. Edit your action to check its permissions again.",
                });
              }
            }
            await input.assertActive();
            let result: unknown;
            if (tool.toolId === "calendar.list_calendars") {
              result = await listCalendarsForUser(account);
            } else if (tool.toolId === "calendar.list_events") {
              result = await listCalendarEventsForUser({
                ...calendarLookupSchema.parse({ ...args, connectionId }),
                ...account,
              });
            } else if (calendar) {
              result = await createCalendarEventForUser({
                ...calendar,
                ...account,
                event: { ...calendar.event, addMeeting: false, attendees: [] },
                operationId,
                retryUnauthorized: false,
              });
            } else if (provider === "linear" && tool.providerToolName) {
              const [call] = await runLinearMcpToolCallsForUser({
                ...account,
                calls: [{ arguments: args, toolName: tool.providerToolName }],
                scope: linearScope,
                writeCatalogAlreadyReviewed: true,
              });
              if (call?.status !== "success") {
                throw new Error(
                  "The connected service could not confirm the action."
                );
              }
              result = call.output;
            } else if (
              provider !== "google_calendar" &&
              tool.providerToolName
            ) {
              result = await callRegisteredConnectorTool({
                ...account,
                arguments: args,
                effect: tool.operation,
                operationId,
                provider,
                toolName: tool.providerToolName,
              });
            } else {
              throw new Error("The connected tool is unavailable.");
            }
            const list = destinationLists.get(tool.toolId);
            if (
              list &&
              result !== null &&
              typeof result === "object" &&
              list.key in result
            ) {
              const rows = z.record(z.string(), z.unknown()).parse(result)[
                list.key
              ];
              for (const row of z.array(destinationSchema).parse(rows)) {
                const entityId = row.calendarId ?? row.id;
                const name = row.name ?? row.title ?? row.content;
                if (!entityId || !name?.trim()) {
                  continue;
                }
                for (const field of list.fields) {
                  const key = JSON.stringify([connectionId, field]);
                  const candidates =
                    destinations.get(key) ?? new Map<string, Destination>();
                  candidates.set(entityId, {
                    name: name.trim(),
                    primary: row.primary === true,
                  });
                  destinations.set(key, candidates);
                }
              }
            }
            return result;
          },
          review: {
            account: tool.accountLabel,
            arguments: args,
            provider,
            targetNames,
          },
        };
      },
      schema,
    })
  );
};

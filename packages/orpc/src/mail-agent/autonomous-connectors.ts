import { ORPCError } from "@orpc/server";
import type { McpAccess } from "@quieter/auth/mcp";
import { z } from "zod";

import {
  createCalendarEventForUser,
  listCalendarEventsForUser,
  listCalendarsForUser,
} from "../calendar/service";
import { formatChatConnectorSelections } from "../connectors/contracts";
import { runLinearMcpToolCallsForUser } from "../connectors/linear-mcp";
import type { LinearMcpScope } from "../connectors/linear-mcp";
import { callRegisteredConnectorTool } from "../connectors/tool-registry";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import {
  agentDigest,
  agentOperationId,
  calendarEventSchema,
  calendarLookupSchema,
  getAgentAccounts,
  loadAgentCatalog,
  resolveMentionedConnectionIds,
} from "./catalog";
import { createConnectorPageReader } from "./connector-pages";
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
  mcpAccess?: McpAccess;
  userId: string;
}) => {
  const ids = new Set(resolveMentionedConnectionIds(input.instruction));
  const text = formatChatConnectorSelections(input.instruction)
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
  const { mcpAccess } = input;
  const accounts = available.filter((account) => {
    if (account.status !== "connected") {
      return false;
    }
    if (!mcpAccess?.features) {
      return true;
    }
    if (account.provider.endsWith("_calendar")) {
      return mcpAccess.features.calendar !== "none";
    }
    return mcpAccess.level !== "mail" && mcpAccess.permissions.manage;
  });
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

// Linear adds tools independently of the app. Unknown tools never run unattended.
const linearReads = new Set([
  "fetch",
  "get_agent_skill",
  "get_attachment",
  "get_diff",
  "get_diff_threads",
  "get_milestone",
  "get_notifications",
  "get_release",
  "get_release_note",
  "get_status_updates",
  "get_template",
  "get_triage_responsibility",
  "get_workspace",
  "list_agent_skills",
  "list_custom_views",
  "list_customer_needs",
  "list_customers",
  "list_diffs",
  "list_home_resources",
  "list_initiative_labels",
  "list_milestones",
  "list_release_notes",
  "list_release_pipelines",
  "list_releases",
  "list_templates",
]);

const requiredDestinations = new Map([
  ["calendar.create_event", ["calendarId"]],
  ["clickup.create_task", ["listId"]],
  ["clickup.update_task", ["taskId"]],
  ["linear.create_comment", ["issueId"]],
  ["linear.create_document", ["project", "issue", "team", "initiative"]],
  ["linear.create_initiative_label", []],
  ["linear.create_issue", ["team", "teamId"]],
  ["linear.create_issue_label", []],
  ["linear.create_project", ["team", "teamId", "teams"]],
  ["linear.mark_notification", ["id"]],
  ["linear.resolve_diff_thread", ["threadId"]],
  ["linear.restore_initiative_label", ["id"]],
  ["linear.restore_issue_label", ["id"]],
  ["linear.restore_project_label", ["id"]],
  [
    "linear.save_comment",
    [
      "id",
      "issueId",
      "projectId",
      "initiativeId",
      "documentId",
      "milestoneId",
      "statusUpdateId",
    ],
  ],
  ["linear.save_customer", []],
  ["linear.save_customer_need", ["id", "customer", "issue", "project"]],
  [
    "linear.save_diff_comment",
    ["urlOrId", "commentId", "parentId", "draftId", "reviewFindingId"],
  ],
  [
    "linear.save_document",
    [
      "id",
      "project",
      "issue",
      "team",
      "initiative",
      "parentDocument",
      "cycle",
      "workspace",
    ],
  ],
  ["linear.save_home_pin", ["pinId", "document"]],
  ["linear.save_home_section", []],
  ["linear.save_initiative", []],
  ["linear.save_initiative_label", []],
  ["linear.save_issue", ["id", "team", "teamId"]],
  ["linear.save_issue_label", []],
  ["linear.save_milestone", ["id", "project"]],
  ["linear.save_project", ["id", "team", "teams", "addTeams", "setTeams"]],
  ["linear.save_project_label", []],
  ["linear.save_release", ["id", "pipeline"]],
  ["linear.save_release_note", ["id", "pipeline"]],
  ["linear.save_status_update", ["id", "project", "initiative"]],
  ["linear.update_comment", ["id", "commentId"]],
  ["linear.update_diff", ["urlOrId"]],
  ["linear.update_document", ["id", "documentId"]],
  ["linear.update_issue", ["id", "issueId"]],
  ["linear.update_project", ["id", "projectId"]],
  ["notion.notion_append_blocks", ["blockId"]],
  ["notion.notion_create_page", ["parentPageId"]],
  ["todoist.complete_task", ["taskId"]],
  ["todoist.create_task", ["projectId"]],
  ["todoist.update_task", ["taskId"]],
]);

const loadConnectorBindings = async (scope: ConnectorScope) => {
  const catalog = await loadAgentCatalog({
    ...scope,
    autonomous: { linearReads, writes: requiredDestinations },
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
      ...(provider === "linear" &&
        tool.toolId !== `linear.${tool.providerToolName}` && {
          providerToolName: tool.providerToolName,
        }),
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
      } else if (requiredDestinations.get(tool.toolId)?.length === 0) {
        description +=
          " Create in this workspace. To change an existing item, use its exact ID or look up the named destination first.";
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

const linearContent = new Set([
  "body",
  "color",
  "content",
  "description",
  "draft",
  "dueDate",
  "estimate",
  "groupType",
  "health",
  "icon",
  "isGroup",
  "keyDocument",
  "name",
  "priority",
  "read",
  "resolved",
  "revenue",
  "size",
  "snoozedUntilAt",
  "startDate",
  "startDateResolution",
  "state",
  "status",
  "statusUpdateType",
  "summary",
  "targetDate",
  "targetDateResolution",
  "tier",
  "title",
  "type",
  "version",
]);

const linearTargets = new Set([
  "addInitiatives",
  "addLabels",
  "addReleases",
  "addTeams",
  "assignee",
  "blockedBy",
  "blocks",
  "customer",
  "cycle",
  "document",
  "domains",
  "externalIds",
  "initiative",
  "issue",
  "labels",
  "lead",
  "leadTeam",
  "milestone",
  "owner",
  "parent",
  "parentDocument",
  "parentInitiatives",
  "pipeline",
  "project",
  "rangeFromRelease",
  "rangeToRelease",
  "relatedTo",
  "releases",
  "section",
  "source",
  "stage",
  "team",
  "teams",
  "template",
  "commentId",
  "documentId",
  "draftId",
  "id",
  "initiativeId",
  "issueId",
  "milestoneId",
  "parentId",
  "pinId",
  "projectId",
  "reviewFindingId",
  "statusUpdateId",
  "teamId",
  "threadId",
  "urlOrId",
]);

const linearNameFields = new Set([
  "team",
  "leadTeam",
  "teams",
  "addTeams",
  "setTeams",
  "project",
  "labels",
  "addLabels",
]);

const destinationLists = new Map([
  [
    "linear.list_teams",
    {
      fields: ["team", "teamId", "leadTeam", "teams", "addTeams", "setTeams"],
      key: "teams",
    },
  ],
  [
    "linear.list_projects",
    {
      fields: [
        "project",
        "projectId",
        "linear.save_project",
        "linear.update_project",
      ],
      key: "projects",
    },
  ],
  [
    "linear.list_issues",
    {
      fields: [
        "issue",
        "issueId",
        "blocks",
        "blockedBy",
        "relatedTo",
        "linear.save_issue",
        "linear.update_issue",
      ],
      key: "issues",
    },
  ],
  [
    "linear.list_documents",
    {
      fields: [
        "document",
        "documentId",
        "parentDocument",
        "linear.save_document",
        "linear.update_document",
      ],
      key: "documents",
    },
  ],
  [
    "linear.list_initiatives",
    {
      fields: [
        "initiative",
        "initiativeId",
        "parentInitiatives",
        "addInitiatives",
        "linear.save_initiative",
      ],
      key: "initiatives",
    },
  ],
  ["linear.list_issue_labels", { fields: ["issueLabels"], key: "labels" }],
  ["linear.list_project_labels", { fields: ["projectLabels"], key: "labels" }],
  [
    "linear.list_initiative_labels",
    { fields: ["initiativeLabels"], key: "labels" },
  ],
  [
    "linear.list_releases",
    {
      fields: ["releases", "addReleases", "rangeFromRelease", "rangeToRelease"],
      key: "releases",
    },
  ],
  [
    "linear.list_customers",
    { fields: ["customer", "linear.save_customer"], key: "customers" },
  ],
  [
    "linear.list_users",
    { fields: ["assignee", "lead", "owner"], key: "users" },
  ],
  [
    "linear.list_milestones",
    {
      fields: ["milestone", "milestoneId", "linear.save_milestone"],
      key: "milestones",
    },
  ],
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

const matchTarget = (instruction: string, value: string, exact = false) => {
  const name = exact ? value : value.trim().toLowerCase();
  if (!name) {
    return null;
  }
  const text = exact ? instruction : instruction.toLowerCase();
  for (
    let index = text.indexOf(name);
    index >= 0;
    index = text.indexOf(name, index + 1)
  ) {
    const adjacent =
      (instruction[index - 1] ?? "") + (instruction[index + name.length] ?? "");
    const literal = instruction.slice(index, index + name.length);
    if (
      !/[\p{L}\p{N}_-]/u.test(adjacent) &&
      (exact || literal.toLowerCase() === name)
    ) {
      return literal;
    }
  }
  return null;
};

type Destination = { name: string; primary: boolean };
const destinationSchema = z.object({
  calendarId: z.string().optional(),
  content: z.string().nullish(),
  id: z.string().optional(),
  name: z.string().optional(),
  primary: z.boolean().optional(),
  title: z.string().optional(),
});

const getDestinationRows = (result: unknown, key: string) => {
  const response = z
    .looseObject({
      structuredContent: z.unknown().optional(),
    })
    .safeParse(result);
  let data: unknown = response.data?.structuredContent ?? result;
  const text = z
    .array(z.object({ text: z.string(), type: z.literal("text") }))
    .length(1)
    .safeParse(response.data?.content);
  if (response.data?.structuredContent === undefined && text.success) {
    try {
      data = JSON.parse(text.data[0].text);
    } catch {
      return [];
    }
  }
  const rows = Array.isArray(data)
    ? data
    : z.record(z.string(), z.unknown()).safeParse(data).data?.[key];
  return z.array(destinationSchema).safeParse(rows).data ?? [];
};

const resolveDestination = (
  target: unknown,
  field: string,
  instruction: string,
  candidates: Map<string, Destination> | undefined,
  acceptsName: boolean
) => {
  if (typeof target !== "string" || !target.trim()) {
    throw new ORPCError("FORBIDDEN", {
      message: "This change needs an exact destination.",
    });
  }
  const primaryAlias = field === "calendarId" && target === "primary";
  const rows = [...(candidates?.entries() ?? [])];
  const folded = target.toLowerCase();
  const named = rows.find(([, item]) => item.name.toLowerCase() === folded);
  const knownId = candidates?.has(target) === true;
  if (
    !primaryAlias &&
    (knownId || !named) &&
    matchTarget(instruction, target, true) !== null
  ) {
    return { id: target, name: target };
  }
  if (
    acceptsName &&
    !named &&
    !rows.some(([key]) => key.toLowerCase() === folded) &&
    /^[\p{L}][\p{L} &/'-]*$/u.test(target)
  ) {
    const literal = matchTarget(instruction, target);
    if (literal !== null) {
      return { id: literal, name: literal };
    }
  }
  const primary = rows.filter(([, item]) => item.primary);
  let selectedId = target;
  if (primaryAlias && primary.length === 1) {
    [[selectedId]] = primary;
  } else if (named && !knownId) {
    [selectedId] = named;
  }
  const selected = candidates?.get(selectedId);
  if (
    !selected ||
    rows.some(
      ([, item]) =>
        item !== selected &&
        item.name.toLowerCase() === selected.name.toLowerCase()
    ) ||
    (primaryAlias && primary.length !== 1) ||
    (matchTarget(instruction, selected.name) === null &&
      !(selected.primary && primary.length === 1))
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Name a unique destination in the action or specify its exact ID.",
    });
  }
  return { id: selectedId, name: selected.name };
};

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
  const readConnectorPage = createConnectorPageReader();
  const destinations = new Map<string, Map<string, Destination>>();
  return bindings.map(
    ({ connectionId, description, id, provider, schema, tool }) => ({
      description,
      effect: tool.operation,
      id,
      prepare(proposed) {
        const args = { ...proposed };
        const account = { connectionId, signal, userId };
        const targetNames: Record<string, string | string[]> = {};
        if (tool.operation === "write") {
          const required = requiredDestinations.get(tool.toolId);
          if (
            !required ||
            (required.length > 0 &&
              !required.some((key) => {
                const target = args[key];
                return Array.isArray(target)
                  ? target.length > 0
                  : target !== undefined;
              }))
          ) {
            throw new ORPCError("FORBIDDEN", {
              message:
                "Choose an exact destination for this change in the action.",
            });
          }
          for (const [field, value] of Object.entries(args)) {
            if (provider === "linear") {
              if (
                linearContent.has(field) &&
                value !== null &&
                typeof value !== "object"
              ) {
                continue;
              }
              if (
                field === "workspace" &&
                value === true &&
                matchTarget(input.instruction, "workspace") !== null
              ) {
                continue;
              }
              const creating =
                tool.toolId.startsWith("linear.create_") ||
                (tool.toolId.startsWith("linear.save_") &&
                  args.id === undefined);
              if (
                (!linearTargets.has(field) &&
                  !(field === "setTeams" && creating)) ||
                (field === "labels" && !creating)
              ) {
                throw new ORPCError("FORBIDDEN", {
                  message: "This change is unavailable in automatic actions.",
                });
              }
              if (Array.isArray(value) && value.length === 0) {
                if (creating || field.startsWith("add")) {
                  continue;
                }
                throw new ORPCError("FORBIDDEN", {
                  message: "This action cannot clear a destination.",
                });
              }
            } else if (field === "connectionId" || !field.endsWith("Id")) {
              continue;
            }
            let key = field === "id" ? tool.toolId : field;
            if (field === "labels" || field === "addLabels") {
              const entity = tool.toolId.split("_").at(-1);
              key = `${entity}Labels`;
            }
            const candidates = destinations.get(
              JSON.stringify([connectionId, key])
            );
            const values: unknown[] = Array.isArray(value) ? value : [value];
            const selected = values.map((target) =>
              resolveDestination(
                target,
                field,
                input.instruction,
                candidates,
                provider === "linear" && linearNameFields.has(field)
              )
            );
            args[field] = Array.isArray(value)
              ? selected.map((item) => item.id)
              : selected[0].id;
            if (selected.some((item) => item.name !== item.id)) {
              targetNames[field] = Array.isArray(value)
                ? selected.map((item) => item.name)
                : selected[0].name;
            }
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
        const operationId = agentOperationId(
          agentDigest({ id, runId: input.runId })
        );
        const review = {
          account: tool.accountLabel,
          arguments: args,
          connectionId,
          provider,
          targetNames,
        };
        const execute = async () => {
          if (tool.operation === "read") {
            await input.assertActive();
          }
          let rawLookup: unknown;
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
              maxOutputBytes: Number.POSITIVE_INFINITY,
              scope: linearScope,
              writeCatalogAlreadyReviewed: true,
            });
            if (call?.status !== "success") {
              throw new Error(
                "The connected service could not confirm the action."
              );
            }
            result = call.output;
          } else if (provider !== "google_calendar" && tool.providerToolName) {
            const { providerToolName } = tool;
            const call = async (values: Record<string, unknown>) => {
              const response = await callRegisteredConnectorTool({
                ...account,
                arguments: values,
                effect: tool.operation,
                operationId,
                preserveStructuredLists: tool.operation === "read",
                provider,
                toolName: providerToolName,
              });
              rawLookup = response;
              return response;
            };
            result =
              tool.operation === "read"
                ? await readConnectorPage(tool, args, call)
                : await call(args);
          } else {
            throw new Error("The connected tool is unavailable.");
          }
          const list = destinationLists.get(tool.toolId);
          if (list) {
            for (const row of getDestinationRows(
              rawLookup ?? result,
              list.key
            )) {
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
                  primary: field === "calendarId" && row.primary === true,
                });
                destinations.set(key, candidates);
              }
            }
          }
          return result;
        };
        if (tool.operation === "read") {
          return { execute, review };
        }
        return {
          preflight: async () => {
            if (provider === "linear") {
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
            return execute;
          },
          review,
        };
      },
      schema,
    })
  );
};

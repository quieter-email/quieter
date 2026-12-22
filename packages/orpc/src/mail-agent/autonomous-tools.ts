import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import type { McpAccess } from "@quieter/auth/mcp";
import type { z } from "zod";

import type { LinearMcpScope } from "../connectors/linear-mcp";
import type { MailRequestContext } from "../gmail-request";
import type { queriesMailOperations } from "../mail/queries";
import { unsupportedPersonalTool } from "../personal-gmail/admission";
import {
  createAutonomousAccountTools,
  getAutonomousAccountActions,
  permitsAutomationTool,
} from "./autonomous-account";
import {
  createAutonomousAssistantTools,
  autonomousAssistantCapabilities,
  gmailOnlyAssistantTools,
} from "./autonomous-assistant";
import {
  createAutonomousBulkTools,
  autonomousBulkCapabilities,
} from "./autonomous-bulk";
import {
  createAutonomousConnectorTools,
  loadAutonomousConnectorCapabilities,
  resolveAutonomousConnections,
} from "./autonomous-connectors";
import {
  autonomousMailCapabilities,
  createAutonomousMailTools,
} from "./autonomous-mail";
import {
  autonomousSendCapabilities,
  createAutonomousSendTools,
} from "./autonomous-send";
import {
  createAutonomousTransactionalTools,
  autonomousTransactionalCapabilities,
} from "./autonomous-transactional";

export type AutonomousContext = {
  assertActive: () => Promise<void>;
  context: MailRequestContext;
  instruction: string;
  mailboxAddress: string;
  mailboxId: string;
  organizationId: string | null;
  provider: "gmail" | "managed";
  message: Awaited<
    ReturnType<typeof queriesMailOperations.getThread>
  >["messages"][number];
  runId: string;
  signal: AbortSignal;
  threadId: string;
};

type Automation = NonNullable<ActionSpecification["automation"]>;
type Dispatch = () => Promise<unknown>;
type PreparedOperation = { review: unknown } & (
  | { execute: Dispatch }
  | { preflight: () => Promise<Dispatch> }
);

export type AutonomousTool = Automation["tools"][number] & {
  description: string;
  prepare: (
    args: Record<string, unknown>
  ) => PreparedOperation | Promise<PreparedOperation>;
  schema: z.ZodObject;
};

const operationLabels = new Map([
  ["draft_mail", "Save draft"],
  ["draft_reply", "Save reply draft"],
  ["schedule_mail", "Schedule email"],
  ["set_starred", "Change star"],
  ["prepare_bulk_mail", "Prepare bulk change"],
  ["stop_bulk_mail", "Stop bulk change"],
  ["transactional_send_email", "Send transactional email"],
  ["transactional_add_suppression", "Suppress recipient"],
  ["create_label", "Create label"],
  ["create_reminder", "Create reminder"],
  ["forward_mail", "Forward email"],
  ["move_to_spam", "Move to Spam"],
  ["move_to_trash", "Move to Trash"],
  ["reply_mail", "Reply"],
  ["send_mail", "Send email"],
  ["set_importance", "Change importance"],
  ["set_placement", "Move conversation"],
  ["set_read", "Change read status"],
  ["snooze", "Snooze conversation"],
  ["update_labels", "Update labels"],
]);

export const getAutonomousToolLabel = (tool: Automation["tools"][number]) => {
  const label = operationLabels.get(tool.id);
  if (label) {
    return label;
  }
  if (tool.id.startsWith("quieter_")) {
    const words = tool.id
      .replace(/^quieter_/u, "")
      .replace(/_[a-f0-9]{16}$/u, "")
      .replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return tool.effect === "read"
    ? "Look up information"
    : "Update connected account";
};

export const getAutonomousCapabilities = async (input: {
  instruction: string;
  userId: string;
  organizationId: string | null;
  provider: AutonomousContext["provider"];
  mcpAccess?: McpAccess;
}) => {
  const allMailboxes =
    !input.mcpAccess || input.mcpAccess.mailboxes.kind === "all";
  const connectionIds = allMailboxes
    ? await resolveAutonomousConnections(input)
    : [];
  const connectors = await loadAutonomousConnectorCapabilities({
    connectionIds,
    userId: input.userId,
  });
  const calendarIds = [
    ...new Set(
      Object.entries(connectors).flatMap(([id, tool]) =>
        id.startsWith("calendar_") ? [tool.connectionId] : []
      )
    ),
  ];
  const capabilities: Record<
    string,
    Pick<AutonomousTool, "description" | "effect"> & {
      connectionId?: string;
      action?: string;
    }
  > = {
    ...autonomousMailCapabilities,
    ...autonomousSendCapabilities,
    ...autonomousBulkCapabilities,
    ...(input.organizationId &&
      allMailboxes &&
      autonomousTransactionalCapabilities),
    ...Object.fromEntries(
      Object.entries(autonomousAssistantCapabilities).filter(
        ([id]) =>
          (allMailboxes || id !== "read_personal_context") &&
          (input.provider === "gmail" || !gmailOnlyAssistantTools.has(id)) &&
          (id !== "list_calendar_availability" || calendarIds.length > 0)
      )
    ),
    ...Object.fromEntries(
      getAutonomousAccountActions(
        calendarIds,
        input.mcpAccess,
        input.organizationId
      )
    ),
    ...connectors,
  };
  const { mcpAccess } = input;
  if (!mcpAccess) {
    return capabilities;
  }
  return Object.fromEntries(
    Object.entries(capabilities).filter(([id, tool]) =>
      permitsAutomationTool(mcpAccess, id, tool.effect)
    )
  );
};

export const loadAutonomousTools = async (
  input: AutonomousContext & {
    automation: Automation;
    linearScope: LinearMcpScope;
  }
) => {
  if (input.automation.tools.some(unsupportedPersonalTool)) {
    const { getPersonalGmailRoute } =
      await import("../personal-gmail/ownership");
    const route = await getPersonalGmailRoute(input.mailboxId);
    if (route.kind !== "production") {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Return to production to run Actions that send mail, schedule work or make bulk changes.",
      });
    }
  }
  const available = [
    ...createAutonomousAssistantTools(input),
    ...createAutonomousBulkTools(input),
    ...createAutonomousTransactionalTools(input),
    ...(await createAutonomousAccountTools(
      input,
      input.automation.connectionIds
    )),
    ...createAutonomousMailTools(input),
    ...createAutonomousSendTools(input),
    ...(await createAutonomousConnectorTools({
      ...input,
      connectionIds: input.automation.connectionIds,
    })),
  ];
  return input.automation.tools.map((grant) => {
    const tool = available.find(
      (candidate) =>
        candidate.id === grant.id && candidate.effect === grant.effect
    );
    if (!tool) {
      throw new ORPCError("CONFLICT", {
        message:
          "A tool for this action changed or is unavailable. Edit the action to check its permissions again.",
      });
    }
    return tool;
  });
};

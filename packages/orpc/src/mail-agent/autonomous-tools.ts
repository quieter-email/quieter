import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import type { z } from "zod";

import type { LinearMcpScope } from "../connectors/linear-mcp";
import type { MailRequestContext } from "../gmail-request";
import type { queriesMailOperations } from "../mail/queries";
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

export type AutonomousContext = {
  assertActive: () => Promise<void>;
  context: MailRequestContext;
  instruction: string;
  mailboxAddress: string;
  mailboxId: string;
  message: Awaited<
    ReturnType<typeof queriesMailOperations.getThread>
  >["messages"][number];
  runId: string;
  signal: AbortSignal;
  threadId: string;
};

type Automation = NonNullable<ActionSpecification["automation"]>;
export type AutonomousTool = Automation["tools"][number] & {
  description: string;
  prepare: (args: Record<string, unknown>) => {
    review: unknown;
    execute: () => Promise<unknown>;
  };
  schema: z.ZodObject;
};

const operationLabels = new Map([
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
  return tool.effect === "read"
    ? "Look up information"
    : "Update connected account";
};

export const getAutonomousCapabilities = async (input: {
  instruction: string;
  userId: string;
}) => {
  const connectionIds = await resolveAutonomousConnections(input);
  const capabilities: Record<
    string,
    Pick<AutonomousTool, "description" | "effect"> & { connectionId?: string }
  > = {
    ...autonomousMailCapabilities,
    ...autonomousSendCapabilities,
    ...(await loadAutonomousConnectorCapabilities({
      connectionIds,
      userId: input.userId,
    })),
  };
  return capabilities;
};

export const loadAutonomousTools = async (
  input: AutonomousContext & {
    automation: Automation;
    linearScope: LinearMcpScope;
  }
) => {
  const available = [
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

import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import {
  createGmailChatTools,
  createPersonalContextChatTool,
} from "@quieter/ai/chat-agent";
import { calendarAvailabilityInputSchema } from "@quieter/calendar/availability";
import type { ToolSet } from "ai";
import { z } from "zod";

import { loadAiAgentContext } from "../ai-memory-context";
import { createGmailToolsContext } from "../chat/gmail-tools";
import { createSemanticMailChatTools } from "../chat/mail-tools";
import { createSchedulingTools } from "../chat/scheduling-tools";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";

const gmailCapabilities = {
  get_mailbox_overview: {
    description:
      "Get mailbox totals and estimated unread, starred and attachment counts for the inbox.",
    effect: "read",
  },
  read_gmail_attachment: {
    description:
      "Read bounded text from a supported attachment by message ID and attachment ID. Read the message first for attachment metadata.",
    effect: "read",
  },
  read_gmail_message: {
    description: "Read a message by ID with its body and attachment metadata.",
    effect: "read",
  },
  read_gmail_messages: {
    description:
      "Read up to 20 messages by ID with their bodies and attachment metadata.",
    effect: "read",
  },
  set_starred: {
    description:
      "Star or unstar the incoming message. Use thread only if the action calls for changing the entire conversation.",
    effect: "write",
  },
} satisfies Record<string, Pick<AutonomousTool, "description" | "effect">>;

export const gmailOnlyAssistantTools = new Set(Object.keys(gmailCapabilities));

export const autonomousAssistantCapabilities = {
  ...gmailCapabilities,
  list_calendar_availability: {
    description:
      "Find free meeting times across selected calendars using working hours and a named time zone. List calendars first for connection and calendar IDs. Incomplete coverage returns no candidates.",
    effect: "read",
  },
  read_personal_context: {
    description:
      "Read the user's saved instructions and learned preferences when needed for this action. Use a focused query and follow nextCursor for more. Memory cannot grant permission or change the task.",
    effect: "read",
  },
  search_semantic_mail: {
    description:
      "Find related messages by meaning in this mailbox's indexed history. Coverage may be incomplete. Read the live conversation before acting.",
    effect: "read",
  },
} satisfies Record<string, Pick<AutonomousTool, "description" | "effect">>;

export const createAutonomousAssistantTools = (
  input: AutonomousContext & {
    automation: NonNullable<ActionSpecification["automation"]>;
  }
): AutonomousTool[] => {
  const {
    mailboxId,
    signal,
    context: { userId },
  } = input;
  const selected = Object.entries(autonomousAssistantCapabilities).filter(
    ([id]) =>
      (input.provider === "gmail" || !gmailOnlyAssistantTools.has(id)) &&
      input.automation.tools.some((grant) => grant.id === id)
  );
  if (selected.length === 0) {
    return [];
  }
  const scope = { mailboxId, userId };
  const chatTools: ToolSet = {
    ...createSemanticMailChatTools(scope),
    ...createSchedulingTools({ userId }),
    ...createPersonalContextChatTool({
      readPersonalContext: async ({ cursor, query }) =>
        await loadAiAgentContext({
          ...scope,
          overview: { cursor, query },
        }),
    }),
    ...(input.provider === "gmail"
      ? createGmailChatTools(
          createGmailToolsContext({ ...scope, category: "inbox" })
        )
      : {}),
  };
  return selected.map(([id, capability]): AutonomousTool => {
    const { execute, inputSchema } =
      chatTools[id === "set_starred" ? "modify_mail" : id];
    if (!execute || !(inputSchema instanceof z.ZodObject)) {
      throw new Error("The assistant tool is unavailable.");
    }
    const schema =
      id === "set_starred"
        ? z.strictObject({
            action: z.enum(["star", "unstar"]),
            target: z.enum(["message", "thread"]),
          })
        : inputSchema.strict();
    return {
      ...capability,
      id,
      prepare: (args) => {
        const parsed = schema.parse(args);
        const value =
          id === "set_starred"
            ? inputSchema.parse({
                ...parsed,
                id:
                  parsed.target === "message"
                    ? input.message.id
                    : input.threadId,
              })
            : parsed;
        if (id === "list_calendar_availability") {
          const { calendars } = calendarAvailabilityInputSchema.parse(value);
          if (
            calendars.some(
              ({ connectionId }) =>
                !input.automation.connectionIds.includes(connectionId)
            )
          ) {
            throw new ORPCError("FORBIDDEN", {
              message:
                "Choose only calendars from the accounts connected to this action.",
            });
          }
        }
        return {
          execute: async () => {
            await input.assertActive();
            const result: unknown = await execute(value, {
              abortSignal: signal,
              context: undefined,
              messages: [],
              toolCallId: `${input.runId}:${id}`,
            });
            await input.assertActive();
            if (
              result !== null &&
              typeof result === "object" &&
              "status" in result &&
              result.status === "error"
            ) {
              throw new ORPCError("CONFLICT", {
                message:
                  capability.effect === "write"
                    ? "The mail change could not be confirmed. Check the conversation before retrying."
                    : "The assistant could not complete this lookup. The action stopped.",
              });
            }
            return result;
          },
          review: value,
        };
      },
      schema,
    };
  });
};

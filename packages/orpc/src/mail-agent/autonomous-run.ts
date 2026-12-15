import { ORPCError } from "@orpc/server";
import {
  checkAutonomousMailOperation,
  checkSkippedMailChanges,
} from "@quieter/ai/mail-action-decisions";
import { dynamicTool } from "ai";
import type { ToolSet } from "ai";

import { getAutonomousToolLabel } from "./autonomous-tools";
import type { AutonomousTool } from "./autonomous-tools";
import { agentDigest } from "./catalog";
import { boundAgentToolOutput } from "./results";

type DecisionContext = Omit<
  Parameters<typeof checkAutonomousMailOperation>[0],
  "description" | "effect" | "operation" | "review"
>;

export type AgentEffect = {
  execute: () => Promise<unknown>;
  inputDigest: string;
  label: string;
  toolCallId: string;
  toolId: string;
};

export const createAutonomousRun = ({
  available,
  assertActive,
  decisionContext,
  enqueueTool,
  runEffect,
  saveDraftId,
}: {
  available: AutonomousTool[];
  assertActive: () => Promise<void>;
  decisionContext: DecisionContext;
  enqueueTool: (execute: () => Promise<unknown>) => Promise<unknown>;
  runEffect: (effect: AgentEffect) => Promise<unknown>;
  saveDraftId: (id: string) => Promise<void>;
}) => {
  const completed = new Set<string>();
  const tools: ToolSet = {};
  let blocked: { error: unknown } | undefined;
  const assertRunning = () => {
    if (blocked) {
      throw blocked.error;
    }
  };
  const invoke = async (tool: AutonomousTool, args: unknown) => {
    assertRunning();
    try {
      await assertActive();
      const prepared = await tool.prepare(tool.schema.parse(args));
      const write = tool.effect !== "read";
      if (write && completed.has(tool.id)) {
        throw new ORPCError("FORBIDDEN", {
          message: "This action reached its limit for changes to one message.",
        });
      }
      const allowed = await checkAutonomousMailOperation({
        ...decisionContext,
        description: tool.description,
        effect: tool.effect,
        operation: tool.id,
        review: prepared.review,
      });
      if (!allowed) {
        throw new ORPCError("FORBIDDEN", {
          message:
            "The proposed operation did not clearly match your saved instruction. The action stopped.",
        });
      }
      await assertActive();
      const execute =
        "preflight" in prepared ? await prepared.preflight() : prepared.execute;
      if (!write) {
        const output = boundAgentToolOutput(await execute());
        const { lookups } = decisionContext;
        lookups.results.push({
          input: boundAgentToolOutput(prepared.review),
          operation: tool.id,
          output,
        });
        while (
          lookups.results.length > 1 &&
          JSON.stringify(lookups.results).length > 16_384
        ) {
          lookups.omitted = true;
          lookups.results.shift();
        }
        return output;
      }
      const result = await runEffect({
        execute,
        inputDigest: agentDigest(prepared.review),
        label: getAutonomousToolLabel(tool),
        toolCallId: `automation:${tool.id}`,
        toolId: `automation:${tool.id}`,
      });
      if (
        (tool.id === "draft_mail" || tool.id === "draft_reply") &&
        typeof result === "object" &&
        result &&
        "draftId" in result &&
        typeof result.draftId === "string"
      ) {
        await saveDraftId(result.draftId);
      }
      completed.add(tool.id);
      return result;
    } catch (error) {
      blocked = { error };
      throw error;
    }
  };

  for (const tool of available) {
    tools[tool.id] = dynamicTool({
      description: tool.description,
      execute: async (args) =>
        await enqueueTool(async () => await invoke(tool, args)),
      inputSchema: tool.schema,
    });
  }
  return {
    assertRunning,
    tools,
    verifyCompletion: async (matched: boolean) => {
      assertRunning();
      const skipped = available.filter(
        (tool) =>
          tool.effect !== "read" &&
          !completed.has(tool.id) &&
          (tool.id !== "create_label" || !completed.has("update_labels"))
      );
      if (
        (completed.size > 0 && !matched) ||
        (matched &&
          skipped.length > 0 &&
          !(await checkSkippedMailChanges({
            ...decisionContext,
            completed: [...completed],
            skipped: skipped.map((tool) => tool.id),
          })))
      ) {
        throw new ORPCError("CONFLICT", {
          message:
            "The action could not confirm all requested changes. Check its activity before trying again.",
        });
      }
    },
  };
};

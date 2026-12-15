import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { agentDigest } from "./catalog";
import type { AgentCatalogTool } from "./catalog";
import { boundAgentToolOutput } from "./results";
import type { AgentContinuation } from "./results";

const pageHandlePrefix = "action-page:";

export const createConnectorPageReader = () => {
  const pageCursors = new Map<
    string,
    {
      continuation: AgentContinuation;
      digest: string;
      tool: AgentCatalogTool;
    }
  >();
  return async (
    tool: AgentCatalogTool,
    args: Record<string, unknown>,
    lookup: (values: Record<string, unknown>) => Promise<unknown>
  ) => {
    const lookupArgs = { ...args };
    const { cursor } = lookupArgs;
    const page =
      typeof cursor === "string" ? pageCursors.get(cursor) : undefined;
    const digest = agentDigest({ ...lookupArgs, cursor: undefined });
    if (
      page ||
      (typeof cursor === "string" && cursor.startsWith(pageHandlePrefix))
    ) {
      if (page?.tool !== tool || page.digest !== digest) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Restart this lookup to continue reading its results.",
        });
      }
      if ("cursor" in page.continuation) {
        lookupArgs.cursor = page.continuation.cursor;
      }
    }
    const result =
      page && "remaining" in page.continuation
        ? page.continuation.remaining
        : await lookup(lookupArgs);
    const cursorInput = z
      .object({
        properties: z.object({
          cursor: z.object({ format: z.string().optional() }),
        }),
      })
      .safeParse(tool.inputSchema).data?.properties.cursor;
    if (!cursorInput) {
      return boundAgentToolOutput(result);
    }
    const handle =
      cursorInput.format === "uuid"
        ? randomUUID()
        : `${pageHandlePrefix}${randomUUID()}`;
    return boundAgentToolOutput(result, {
      handle,
      save: (continuation) => {
        pageCursors.set(handle, { continuation, digest, tool });
      },
    });
  };
};

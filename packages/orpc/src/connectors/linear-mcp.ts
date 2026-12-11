import { createMCPClient } from "@ai-sdk/mcp";
import type { MCPClient } from "@ai-sdk/mcp";
import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

import { linearReadTools } from "./contracts";
import {
  ConnectorHttpError,
  LINEAR_MCP_URL,
  runAuthorizedConnector,
} from "./runtime";

const MCP_REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_CALLS = 4;
const DEFAULT_MAX_OUTPUT_BYTES = 8000;

// Workers extend fetch with preconnect for subrequest connection warming; the
// Node runtime leaves it unset, so it stays optional here.
type PreconnectableFetch = typeof fetch & {
  preconnect?: (url: string | URL) => void;
};
const workersFetch: PreconnectableFetch = fetch;

const normalizeLinearMcpToolName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/^linear[-_:]/u, "")
    .replace(/^linear_/u, "");

export const isMutatingLinearMcpTool = (tool: { name: string }) => {
  const name = normalizeLinearMcpToolName(tool.name);
  return !linearReadTools.has(name);
};

/**
 * Connecting and tool discovery take no signal of their own, but every request the
 * client makes goes through this fetch, so cancellation and a ceiling are applied
 * here instead. Without it a stalled Linear holds the caller open indefinitely.
 */
const createBoundedFetch = (signal?: AbortSignal): typeof fetch =>
  Object.assign(
    async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1]
    ) => {
      const signals = [AbortSignal.timeout(MCP_REQUEST_TIMEOUT_MS)];
      if (signal !== undefined) {
        signals.push(signal);
      }
      if (init?.signal) {
        signals.push(init.signal);
      }

      const response = await fetch(input, {
        ...init,
        signal: AbortSignal.any(signals),
      });
      // The SDK can turn a JSON-RPC response body into an error without its HTTP status.
      if (init?.method === "POST" && response.status === 401) {
        await response.body?.cancel().catch(() => null);
        throw new ConnectorHttpError("Linear rejected the account.", 401);
      }
      return response;
    },
    { preconnect: workersFetch.preconnect }
  );
const openLinearMcpConnection = async (input: {
  accessToken: string;
  signal?: AbortSignal;
}) => {
  const client = await createMCPClient({
    maxRetries: 0,
    transport: {
      fetch: createBoundedFetch(input.signal),
      headers: { Authorization: `Bearer ${input.accessToken}` },
      type: "http",
      url: LINEAR_MCP_URL,
    },
  });
  let tools: ReturnType<MCPClient["listTools"]> | undefined;
  return {
    client,
    listTools: async (signal?: AbortSignal, refresh = false) => {
      signal?.throwIfAborted();
      const request =
        !refresh && tools !== undefined
          ? tools
          : client.listTools({ options: { signal } });
      tools = request;
      try {
        return await request;
      } catch (error) {
        if (tools === request) {
          tools = undefined;
        }
        throw error;
      }
    },
  };
};

type LinearMcpConnection = Awaited<ReturnType<typeof openLinearMcpConnection>>;

export const createLinearMcpScope = (signal: AbortSignal) => {
  const connections = new Map<string, Promise<LinearMcpConnection>>();
  let closed = false;
  return {
    close: async () => {
      closed = true;
      const active = [...connections.values()];
      connections.clear();
      await Promise.allSettled(
        active.map(async (connection) => {
          const { client } = await connection;
          await client.close();
        })
      );
    },
    get: async (connectionId: string, accessToken: string) => {
      signal.throwIfAborted();
      if (closed) {
        throw new Error("This connected account session has ended.");
      }
      const key = JSON.stringify([connectionId, accessToken]);
      const existing = connections.get(key);
      if (existing !== undefined) {
        return await existing;
      }
      const connection = openLinearMcpConnection({ accessToken, signal });
      connections.set(key, connection);
      try {
        return await connection;
      } catch (error) {
        if (connections.get(key) === connection) {
          connections.delete(key);
        }
        throw error;
      }
    },
  };
};

export type LinearMcpScope = ReturnType<typeof createLinearMcpScope>;

const withLinearMcpClient = async <TValue>(
  input: {
    accessToken: string;
    connectionId?: string;
    scope?: LinearMcpScope;
    signal?: AbortSignal;
  },
  run: (connection: LinearMcpConnection) => Promise<TValue>
) => {
  input.signal?.throwIfAborted();
  if (input.scope !== undefined && input.connectionId !== undefined) {
    return await run(
      await input.scope.get(input.connectionId, input.accessToken)
    );
  }
  const connection = await openLinearMcpConnection(input);

  try {
    return await run(connection);
  } finally {
    await connection.client.close();
  }
};

export type LinearMcpToolDescriptor = {
  description?: string;
  inputSchema?: unknown;
  name: string;
};

export type LinearMcpToolCallInput = {
  arguments?: Record<string, unknown>;
  toolName: string;
};

export type LinearMcpToolCallResult = {
  arguments?: Record<string, unknown>;
  durationMs: number;
  error?: string;
  output?: unknown;
  status: "error" | "success";
  toolName: string;
};

const linearMcpErrorTextSchema = z.looseObject({
  text: z.string(),
  type: z.literal("text"),
});

const truncateToolOutput = (output: unknown, maxOutputBytes: number) => {
  if (maxOutputBytes === Number.POSITIVE_INFINITY) {
    return output;
  }
  const serialized = JSON.stringify(output) ?? "";
  if (Buffer.byteLength(serialized) <= maxOutputBytes) {
    return output;
  }

  const result = { truncated: true, value: "" };
  let remaining = maxOutputBytes - Buffer.byteLength(JSON.stringify(result));
  let end = 0;
  for (const character of serialized) {
    // Wrapping JSON as a string escapes quotes and backslashes a second time.
    remaining -=
      character === '"' || character === "\\"
        ? 2
        : Buffer.byteLength(character);
    if (remaining < 0) {
      break;
    }
    end += character.length;
  }
  result.value = serialized.slice(0, end);
  return result;
};

const callTool = async (input: {
  call: LinearMcpToolCallInput;
  client: MCPClient;
  maxOutputBytes: number;
  signal?: AbortSignal;
}): Promise<LinearMcpToolCallResult> => {
  const startedAt = Date.now();
  const base = {
    ...(input.call.arguments ? { arguments: input.call.arguments } : {}),
    toolName: input.call.toolName,
  };
  const mutates = isMutatingLinearMcpTool({ name: input.call.toolName });

  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
    (serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write" ||
      serverEnv.QUIETER_LOCAL_LINEAR_WRITES !== true) &&
    mutates
  ) {
    return {
      ...base,
      durationMs: Date.now() - startedAt,
      error:
        "This development environment can read connected accounts, but cannot change them.",
      status: "error",
    };
  }
  try {
    const output: unknown = await input.client.callTool({
      arguments: input.call.arguments ?? {},
      name: input.call.toolName,
      options: { signal: input.signal },
    });
    // MCP reports in-band tool failures through isError instead of the
    // transport rejecting, so a resolved result can still be an error.
    if (
      typeof output === "object" &&
      output !== null &&
      "isError" in output &&
      output.isError === true
    ) {
      const contentItems =
        "content" in output && Array.isArray(output.content)
          ? output.content
          : [];
      const detail = contentItems
        .flatMap((item) => {
          const parsed = linearMcpErrorTextSchema.safeParse(item);
          return parsed.success ? [parsed.data.text] : [];
        })
        .join("\n")
        .slice(0, 500);
      return {
        ...base,
        durationMs: Date.now() - startedAt,
        error: detail === "" ? "The Linear tool reported an error." : detail,
        status: "error",
      };
    }
    return {
      ...base,
      durationMs: Date.now() - startedAt,
      output: truncateToolOutput(output, input.maxOutputBytes),
      status: "success",
    };
  } catch (error) {
    if (error instanceof ConnectorHttpError && error.status === 401) {
      throw error;
    }
    const message =
      error instanceof Error ? error.message : "Tool call failed.";
    return {
      ...base,
      durationMs: Date.now() - startedAt,
      error: mutates
        ? "The change could not be confirmed. Check the affected item before trying again."
        : message,
      status: "error",
    };
  }
};

export const listLinearMcpToolsForUser = async (input: {
  connectionId?: string;
  refresh?: boolean;
  scope?: LinearMcpScope;
  signal?: AbortSignal;
  userId: string;
}): Promise<LinearMcpToolDescriptor[]> =>
  await runAuthorizedConnector(
    { ...input, provider: "linear" },
    async (accessToken, signal) =>
      await withLinearMcpClient(
        { ...input, accessToken, signal },
        async (connection) => {
          const { tools } = await connection.listTools(signal, input.refresh);
          return tools.map((tool) => ({
            ...(tool.description === undefined
              ? {}
              : { description: tool.description }),
            ...(tool.inputSchema === undefined
              ? {}
              : { inputSchema: tool.inputSchema }),
            name: tool.name,
          }));
        }
      )
  );

export const runLinearMcpToolCallsForUser = async (input: {
  calls: LinearMcpToolCallInput[];
  connectionId?: string;
  maxCalls?: number;
  maxOutputBytes?: number;
  scope?: LinearMcpScope;
  signal?: AbortSignal;
  userId: string;
  writeCatalogAlreadyReviewed?: boolean;
}): Promise<LinearMcpToolCallResult[]> => {
  const calls = input.calls.slice(0, input.maxCalls ?? DEFAULT_MAX_CALLS);
  const includesWrite = calls.some((call) =>
    isMutatingLinearMcpTool({ name: call.toolName })
  );
  return await runAuthorizedConnector(
    {
      ...input,
      provider: "linear",
      replayAfterRefresh: includesWrite ? false : undefined,
    },
    async (accessToken, signal) =>
      await withLinearMcpClient(
        { ...input, accessToken, signal },
        async (connection) => {
          const { tools } = await connection.listTools(
            signal,
            includesWrite && input.writeCatalogAlreadyReviewed !== true
          );
          const results: LinearMcpToolCallResult[] = [];
          for (const call of calls) {
            const descriptor = tools.find(
              (tool) => tool.name === call.toolName
            );
            if (!descriptor) {
              throw new Error(
                "The connected action is no longer available. Review it again."
              );
            }
            const schema = z.fromJSONSchema(
              z.record(z.string(), z.unknown()).parse(descriptor.inputSchema)
            );
            schema.parse(call.arguments ?? {});
            // oxlint-disable-next-line eslint/no-await-in-loop -- Tool calls may depend on earlier results or mutate the same workspace.
            const result = await callTool({
              call,
              client: connection.client,
              maxOutputBytes: input.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
              signal,
            });
            results.push(result);
          }
          return results;
        }
      )
  );
};

import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { McpAccount } from "@quieter/auth/mcp";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import {
  listMcpEvents,
  McpEventError,
  mcpEventsEnabled,
  subscribeMcpEvent,
  unsubscribeMcpEvent,
} from "@quieter/orpc/mcp-events";
import { z } from "zod";

import { reportServerError } from "../public-http/runtime";

const subscription = { params: z.looseObject({}) };
const eventList = { params: z.object({ cursor: z.null().optional() }) };

const checkSubscriptionRate = async (account: McpAccount) => {
  const rate = await consumeRateLimit({
    key: `mcp-events-subscribe:${account.id}`,
    limit: 12,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    throw new McpEventError(
      -32_013,
      "Too many subscription requests. Try again shortly."
    );
  }
};

const eventFailure = (error: unknown, operation: string) => {
  if (error instanceof McpEventError) {
    return new ProtocolError(error.code, error.message, error.data);
  }
  // Database and callback errors can contain private webhook URLs.
  const failure = new ProtocolError(
    ProtocolErrorCode.InternalError,
    `Could not process ${operation}.`
  );
  reportServerError(failure, "quieter-mcp-events");
  return failure;
};

export const registerMailEvents = (mcp: McpServer, account: McpAccount) => {
  if (!mcpEventsEnabled(account)) {
    return;
  }
  const { server } = mcp;
  const capabilities = { ...server.getCapabilities(), events: {} };
  server.registerCapabilities(capabilities);
  server.setRequestHandler("events/list", eventList, listMcpEvents);
  for (const method of ["events/subscribe", "events/unsubscribe"]) {
    server.setRequestHandler(
      method,
      subscription,
      async ({ _meta, ...params }) => {
        try {
          if (method === "events/unsubscribe") {
            return await unsubscribeMcpEvent(account, params);
          }
          await checkSubscriptionRate(account);
          return await subscribeMcpEvent(account, params);
        } catch (error) {
          throw eventFailure(error, method);
        }
      }
    );
  }
};

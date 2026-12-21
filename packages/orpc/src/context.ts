import type {
  RequestHeadersPluginContext,
  ResponseHeadersPluginContext,
} from "@orpc/server/plugins";
import type { McpAccess } from "@quieter/auth/mcp";
import { assertDatabaseConfigured, db } from "@quieter/database/client";

export type OrpcContext = {
  actionUser?: {
    email: string;
    id: string;
    name: string;
    onboardingCompletedAt: Date | null;
    termsAcceptedAt: Date | null;
  };
  db: typeof db;
  disableUndoHold?: boolean;
  headers: Headers;
  mcpAccess?: McpAccess;
  mcpUser?: { email: string; id: string; name: string };
  reviewedRuleSetRevision?: string;
  scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  signal?: AbortSignal;
} & RequestHeadersPluginContext &
  ResponseHeadersPluginContext;

export const createOrpcContext = (
  options: {
    disableUndoHold?: boolean;
    req?: Request;
    headers?: HeadersInit;
    mcpAccess?: McpAccess;
    mcpUser?: OrpcContext["mcpUser"];
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  } = {}
): OrpcContext => {
  assertDatabaseConfigured();

  return {
    db,
    disableUndoHold: options.disableUndoHold,
    headers: new Headers(options.req?.headers ?? options.headers),
    mcpAccess: options.mcpAccess,
    mcpUser: options.mcpUser,
    scheduleBackgroundTask: options.scheduleBackgroundTask,
    signal: options.req?.signal,
  };
};

export const getRequestHeaders = (context: OrpcContext): Headers =>
  context.reqHeaders ?? context.headers;

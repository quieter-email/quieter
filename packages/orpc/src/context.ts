import type {
  RequestHeadersPluginContext,
  ResponseHeadersPluginContext,
} from "@orpc/server/plugins";
import { assertDatabaseConfigured, db } from "@quieter/database/client";

export type OrpcContext = {
  db: typeof db;
  disableUndoHold?: boolean;
  headers: Headers;
  mcpUser?: { email: string; id: string; name: string };
  scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  signal?: AbortSignal;
} & RequestHeadersPluginContext &
  ResponseHeadersPluginContext;

export const createOrpcContext = (
  options: {
    disableUndoHold?: boolean;
    req?: Request;
    headers?: HeadersInit;
    mcpUser?: OrpcContext["mcpUser"];
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  } = {}
): OrpcContext => {
  assertDatabaseConfigured();

  return {
    db,
    disableUndoHold: options.disableUndoHold,
    headers: new Headers(options.req?.headers ?? options.headers),
    mcpUser: options.mcpUser,
    scheduleBackgroundTask: options.scheduleBackgroundTask,
    signal: options.req?.signal,
  };
};

export const getRequestHeaders = (context: OrpcContext): Headers =>
  context.reqHeaders ?? context.headers;

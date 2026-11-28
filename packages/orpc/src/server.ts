import { RPCHandler } from "@orpc/server/fetch";
import {
  BatchHandlerPlugin,
  RequestHeadersPlugin,
  ResponseHeadersPlugin,
} from "@orpc/server/plugins";
import { reportError as reportRuntimeError } from "@quieter/observability";

import {
  ORPC_BATCH_COUNT_HEADER,
  ORPC_BATCH_ENDPOINT,
  ORPC_BATCH_MAX_SIZE,
  ORPC_BATCH_PATHS,
} from "./batching";
import type { OrpcContext } from "./context";
import { getPersonalActionCutoverError } from "./mail-agent/cutover";
import { appRouter } from "./routers/index";

export { appRouter } from "./routers/index";

const logOrpcError = (
  error: unknown,
  reportError?: (error: unknown) => void
) => {
  if (reportError === undefined) {
    reportRuntimeError(error, { boundary: "orpc" });
    return;
  }

  reportError(error);
};

const batchHandler = new BatchHandlerPlugin<OrpcContext>({
  headers: { "cache-control": "private, no-store" },
  mapRequestItem(request, { prefix, request: envelope }) {
    const base = prefix ?? "";
    const path = request.url.pathname;
    const allowed =
      request.method === "POST" &&
      request.url.origin === envelope.url.origin &&
      path.startsWith(`${base}/`) &&
      ORPC_BATCH_PATHS.has(path.slice(base.length));
    return {
      ...request,
      headers: envelope.headers,
      url: allowed
        ? request.url
        : new URL(`${base}/__unavailable_in_batch__`, envelope.url),
    };
  },
  maxSize: ORPC_BATCH_MAX_SIZE,
});

export const createOrpcHandler = (options?: {
  reportError?: (error: unknown) => void;
}): RPCHandler<OrpcContext> =>
  new RPCHandler(appRouter, {
    interceptors: [
      async (interceptorOptions) => {
        try {
          return await interceptorOptions.next();
        } catch (error) {
          const cutoverError = getPersonalActionCutoverError(error);
          if (cutoverError !== null) {
            throw cutoverError;
          }
          logOrpcError(error, options?.reportError);
          throw error;
        }
      },
    ],
    plugins: [
      new RequestHeadersPlugin(),
      new ResponseHeadersPlugin(),
      batchHandler,
      {
        init(config) {
          config.rootInterceptors ??= [];
          config.rootInterceptors.unshift(async (requestOptions) => {
            const { request, prefix } = requestOptions;
            const mode = request.headers["x-orpc-batch"];
            if (mode === undefined) {
              return await requestOptions.next();
            }
            if (
              mode === "buffered" &&
              request.method === "POST" &&
              request.url.pathname === `${prefix ?? ""}${ORPC_BATCH_ENDPOINT}`
            ) {
              let body: unknown;
              try {
                body = await request.body();
              } catch {
                /* An unreadable body is an invalid envelope. */
              }
              if (
                Array.isArray(body) &&
                body.length > 0 &&
                body.length <= ORPC_BATCH_MAX_SIZE &&
                request.headers[ORPC_BATCH_COUNT_HEADER] === String(body.length)
              ) {
                return await requestOptions.next();
              }
            }
            return {
              matched: true,
              response: {
                body: "Invalid batch request",
                headers: {},
                status: 400,
              },
            };
          });
        },
        // Keep all procedures within the envelope's request-scoped database lifetime.
        order: batchHandler.order + 1,
      },
    ],
  });

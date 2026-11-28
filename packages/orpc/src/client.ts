import type { InferClientInputs, InferClientOutputs } from "@orpc/client";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { BatchLinkPlugin } from "@orpc/client/plugins";
import type { RouterClient } from "@orpc/server";

import type { AppRouter } from "./routers/index";

export { AI_MEMORY_BULK_DELETE_LIMIT } from "./ai-memory-contract";

type HeaderMap = Record<string, string>;
type OrpcClientContext = Record<never, never>;
type UrlSource = string | URL | (() => string | URL | Promise<string | URL>);

export type { AppRouter } from "./routers/index";
export type AppRouterClient = RouterClient<AppRouter, OrpcClientContext>;
export type RouterInputs = InferClientInputs<AppRouterClient>;
export type RouterOutputs = InferClientOutputs<AppRouterClient>;

// Batch secondary JSON reads so a busy batch cannot delay the message body.
export const ORPC_BATCH_PATHS: ReadonlySet<string> = new Set([
  "/mail/getLabelOrganization",
  "/mail/listLabels",
  "/mail/listLabelSuggestions",
  "/mail/listVerificationCodes",
  "/mailAgent/threadResults",
  "/reminders/preferences",
]);
export const ORPC_BATCH_COUNT_HEADER = "x-quieter-orpc-batch-count";
export const ORPC_BATCH_ENDPOINT = "/__batch__";
export const ORPC_BATCH_MAX_SIZE = 10;

export const createOrpcClient = (options?: {
  fetch?: typeof globalThis.fetch;
  url?: UrlSource;
  headers?: HeaderMap | (() => HeaderMap | Promise<HeaderMap>);
}): AppRouterClient => {
  const headers = options?.headers;
  // A shared SSR client can resolve a different URL and auth headers for each request.
  const canBatch =
    typeof headers !== "function" && typeof options?.url !== "function";
  const link = new RPCLink<OrpcClientContext>({
    fetch: options?.fetch,
    headers:
      headers === undefined
        ? undefined
        : async (_options, _path, _input) =>
            typeof headers === "function" ? await headers() : headers,
    interceptors: canBatch
      ? [
          async (call) => {
            const { path, signal } = call;
            if (!signal || !ORPC_BATCH_PATHS.has(`/${path.join("/")}`)) {
              return await call.next();
            }
            signal.throwIfAborted();
            const cancellation = Promise.withResolvers<never>();
            const abort = () => {
              cancellation.reject(signal.reason);
            };
            signal.addEventListener("abort", abort, { once: true });
            try {
              return await Promise.race([call.next(), cancellation.promise]);
            } finally {
              signal.removeEventListener("abort", abort);
            }
          },
        ]
      : undefined,
    plugins: canBatch
      ? [
          new BatchLinkPlugin<OrpcClientContext>({
            groups: [
              {
                condition: ({ path, request }) =>
                  request.method === "POST" &&
                  ORPC_BATCH_PATHS.has(`/${path.join("/")}`),
                context: {},
              },
            ],
            headers: (calls) => ({
              ...calls[0].request.headers,
              [ORPC_BATCH_COUNT_HEADER]: String(calls.length),
            }),
            maxSize: ORPC_BATCH_MAX_SIZE,
            mode: "buffered",
            url: ([{ path, request }]) => {
              const suffix = `/${path.join("/")}`;
              const url = new URL(request.url);
              url.pathname =
                url.pathname.slice(0, -suffix.length) + ORPC_BATCH_ENDPOINT;
              return url;
            },
          }),
        ]
      : undefined,
    url: options?.url ?? "/api/orpc",
  });

  return createORPCClient<AppRouterClient>(link);
};

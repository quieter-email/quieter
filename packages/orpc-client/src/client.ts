import type { InferClientInputs, InferClientOutputs } from "@orpc/client";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { BatchLinkPlugin } from "@orpc/client/plugins";
import type { RouterClient } from "@orpc/server";

import type { AppRouter } from "../../orpc/src/routers/index";
import {
  ORPC_BATCH_COUNT_HEADER,
  ORPC_BATCH_ENDPOINT,
  ORPC_BATCH_MAX_SIZE,
  ORPC_BATCH_PATHS,
} from "./batching";

export { AI_MEMORY_BULK_DELETE_LIMIT } from "./ai-memory-contract";
export {
  ORPC_BATCH_COUNT_HEADER,
  ORPC_BATCH_ENDPOINT,
  ORPC_BATCH_MAX_SIZE,
  ORPC_BATCH_PATHS,
} from "./batching";

type HeaderMap = Record<string, string>;
type OrpcClientContext = Record<never, never>;
type UrlSource = string | URL | (() => string | URL | Promise<string | URL>);

export type { AppRouter } from "../../orpc/src/routers/index";
export type AppRouterClient = RouterClient<AppRouter, OrpcClientContext>;
export type RouterInputs = InferClientInputs<AppRouterClient>;
export type RouterOutputs = InferClientOutputs<AppRouterClient>;

const readRequestHeader = (
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  name: string
): string | null => {
  if (init?.headers !== undefined) {
    const value = new Headers(init.headers).get(name);
    if (value !== null) {
      return value;
    }
  }
  return input instanceof Request ? input.headers.get(name) : null;
};

const wrapBatchErrorFetch =
  (baseFetch: typeof globalThis.fetch): typeof globalThis.fetch =>
  async (input, init) => {
    const response = await baseFetch(input, init);
    if (
      response.ok ||
      readRequestHeader(input, init, "x-orpc-batch") !== "buffered"
    ) {
      return response;
    }
    const count = Number(
      readRequestHeader(input, init, ORPC_BATCH_COUNT_HEADER)
    );
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > ORPC_BATCH_MAX_SIZE
    ) {
      return response;
    }
    const contentType = response.headers.get("content-type") ?? "";
    const text = await response.text();
    let body: unknown = text;
    if (contentType.includes("application/json")) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed)) {
          return new Response(text, {
            headers: response.headers,
            status: response.status,
            statusText: response.statusText,
          });
        }
        body = parsed;
      } catch {
        /* Fall back to the raw response text when JSON parsing fails. */
      }
    }
    const headers = Object.fromEntries(response.headers.entries());
    // Expand outer HTTP failures (such as 429 rate limits) into per-item batch responses
    // so RPCLink preserves the HTTP status instead of throwing Invalid batch response.
    const items = Array.from({ length: count }, (_, index) => ({
      body,
      headers,
      index,
      status: response.status,
    }));
    // oxlint-disable-next-line unicorn/prefer-response-static-json -- React Native's Response lacks the static json method.
    return new Response(JSON.stringify(items), {
      headers: { "content-type": "application/json" },
      status: 200,
    });
  };

export const createOrpcClient = (options?: {
  fetch?: typeof globalThis.fetch;
  url?: UrlSource;
  headers?: HeaderMap | (() => HeaderMap | Promise<HeaderMap>);
}): AppRouterClient => {
  const headers = options?.headers;
  // A shared SSR client can resolve a different URL and auth headers for each request.
  const canBatch =
    typeof headers !== "function" && typeof options?.url !== "function";
  const baseFetch = options?.fetch ?? globalThis.fetch;
  const link = new RPCLink<OrpcClientContext>({
    fetch: canBatch ? wrapBatchErrorFetch(baseFetch) : options?.fetch,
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
              const url =
                request.url instanceof URL
                  ? new URL(request.url.href)
                  : new URL(
                      request.url,
                      globalThis.location?.href ?? "http://localhost"
                    );
              if (!url.pathname.endsWith(suffix)) {
                throw new Error(
                  `Unexpected oRPC batch URL pathname: ${url.pathname}`
                );
              }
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

import { createOrpcClient } from "@quieter/orpc-client";
import { isNonTransientClientError } from "@quieter/orpc-client/client-errors";
import {
  createTanstackQueryUtils,
  orpcQueryDefaults,
} from "@quieter/orpc-client/query";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { fetch as nativeFetch } from "expo/fetch";

import { normalizeMobileResponse } from "./reader-response";

export const createMobileDataClient = ({
  apiOrigin,
  headers,
  onUnauthorized,
}: {
  apiOrigin: URL;
  headers: () => Record<string, string> | Promise<Record<string, string>>;
  onUnauthorized?: () => void;
}) => {
  const onError = (error: Error) => {
    if ("code" in error && error.code === "UNAUTHORIZED") {
      onUnauthorized?.();
    }
  };
  const rpc = createOrpcClient({
    fetch: async (input, init) =>
      normalizeMobileResponse(
        await nativeFetch(input, {
          ...init,
          credentials: "omit",
          redirect: "error",
        })
      ),
    headers,
    url: new URL("/api/orpc", apiOrigin),
  });

  return {
    orpc: createTanstackQueryUtils(rpc),
    queryClient: new QueryClient({
      defaultOptions: orpcQueryDefaults,
      mutationCache: new MutationCache({ onError }),
      queryCache: new QueryCache({
        onError(error, query) {
          onError(error);
          if (
            (query.meta?.clearOnAccessLoss === true ||
              query.queryKey[0] === "mail") &&
            isNonTransientClientError(error)
          ) {
            query.setState({ data: undefined, dataUpdatedAt: 0 });
          }
        },
      }),
    }),
    rpc,
  };
};
export type MobileClient = ReturnType<typeof createMobileDataClient>;

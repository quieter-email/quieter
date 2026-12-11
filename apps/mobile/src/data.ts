import { createOrpcClient } from "@quieter/orpc-client";
import {
  createTanstackQueryUtils,
  orpcQueryDefaults,
} from "@quieter/orpc-client/query";
import { QueryClient } from "@tanstack/react-query";

export const createMobileDataClient = ({
  apiOrigin,
  headers,
}: {
  apiOrigin: URL;
  headers: () => Record<string, string> | Promise<Record<string, string>>;
}) => {
  const rpc = createOrpcClient({
    fetch: async (input, init) =>
      await globalThis.fetch(input, { ...init, credentials: "omit" }),
    headers,
    url: new URL("/api/orpc", apiOrigin),
  });

  return {
    orpc: createTanstackQueryUtils(rpc),
    queryClient: new QueryClient({ defaultOptions: orpcQueryDefaults }),
    rpc,
  };
};

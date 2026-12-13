import type { DefaultOptions } from "@tanstack/query-core";

import { shouldRetryOrpcError } from "./client-errors";

export { createTanstackQueryUtils } from "@orpc/tanstack-query";

export const orpcQueryDefaults = {
  mutations: { retry: false },
  queries: {
    gcTime: 30 * 60 * 1000,
    retry: shouldRetryOrpcError,
  },
} satisfies DefaultOptions;

export {
  verificationCodesQueryOptions,
  type VerificationScope,
} from "./verification-codes";

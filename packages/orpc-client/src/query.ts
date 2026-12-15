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

export const MAILBOX_ACCOUNT_HEALTH_CHECK_INTERVAL_MS = 1000 * 60 * 30;
export const MAILBOX_METADATA_STALE_MS = 1000 * 60;

export const mailboxRefreshOptions = {
  meta: { clearOnAccessLoss: true },
  refetchInterval: ({
    state: { data, dataUpdatedAt, status },
  }: {
    state: {
      data?: { refreshAfterMs?: number };
      dataUpdatedAt: number;
      status: string;
    };
  }): number =>
    status === "error" || data?.refreshAfterMs === undefined
      ? MAILBOX_ACCOUNT_HEALTH_CHECK_INTERVAL_MS
      : Math.max(
          1000,
          Math.min(
            MAILBOX_ACCOUNT_HEALTH_CHECK_INTERVAL_MS,
            dataUpdatedAt + data.refreshAfterMs - Date.now()
          )
        ),
  refetchIntervalInBackground: false,
  refetchOnMount: "always",
  refetchOnReconnect: "always",
  refetchOnWindowFocus: true,
  staleTime: MAILBOX_METADATA_STALE_MS,
} as const;

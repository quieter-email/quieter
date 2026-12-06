import { ORPCError } from "@orpc/client";
import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import { toast } from "@quieter/ui/toast";
import * as Sentry from "@sentry/react";

/**
 * Surfaces a failed action as a toast: server-written messages are shown for
 * user-driven errors and recognized service interruptions. Other failures get
 * a generic retry message and, unless it is an expected state, a report.
 */
export const toastError = (
  error: unknown,
  {
    boundary,
    fallback = "Something went wrong. Please try again.",
    report = true,
  }: { boundary?: string; fallback?: string; report?: boolean } = {}
) => {
  let current: unknown = error;
  const visited = new Set<unknown>();
  while (
    current !== null &&
    current !== undefined &&
    typeof current === "object" &&
    !visited.has(current)
  ) {
    visited.add(current);
    const candidate = current as {
      cause?: unknown;
      message?: unknown;
      status?: unknown;
    };
    if (typeof candidate.status === "number") {
      if (
        ((candidate.status >= 400 && candidate.status < 500) ||
          (current instanceof ORPCError &&
            current.code === "MAIL_PROVIDER_UNAVAILABLE")) &&
        typeof candidate.message === "string" &&
        candidate.message.trim().length > 0
      ) {
        toast.error(candidate.message);
        return;
      }
      break;
    }
    current = candidate.cause;
  }

  if (report && !isExpectedClientError(error)) {
    Sentry.captureException(
      error,
      ...(boundary === undefined ? [] : [{ tags: { boundary } }])
    );
  }
  toast.error(fallback);
};

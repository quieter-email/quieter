import { ORPCError } from "@orpc/client";
import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import { mailProviderUnavailableErrorDataSchema } from "@quieter/orpc/errors";
import { toast } from "@quieter/ui/toast";
import * as Sentry from "@sentry/react";

/**
 * Surfaces a failed action as a toast: server-written messages are shown for
 * user-driven errors. Other failures get app-written retry guidance and,
 * unless they are expected, a report.
 */
export const toastError = (
  error: unknown,
  {
    boundary,
    fallback,
    report = true,
  }: { boundary?: string; fallback?: string; report?: boolean } = {}
) => {
  let current: unknown = error;
  let fallbackMessage = fallback ?? "Something went wrong. Please try again.";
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
        candidate.status >= 400 &&
        candidate.status < 500 &&
        typeof candidate.message === "string" &&
        candidate.message.trim().length > 0
      ) {
        toast.error(candidate.message);
        return;
      }
      if (
        candidate.status === 503 &&
        current instanceof ORPCError &&
        current.code === "MAIL_PROVIDER_UNAVAILABLE" &&
        mailProviderUnavailableErrorDataSchema.safeParse(current.data).success
      ) {
        const guidance = current === error ? undefined : fallback;
        fallbackMessage = `Gmail is temporarily unavailable. ${guidance ?? "Try again shortly."}`;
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
  toast.error(fallbackMessage);
};

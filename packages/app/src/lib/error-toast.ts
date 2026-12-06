import { ORPCError } from "@orpc/client";
import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import { mailProviderUnavailableErrorDataSchema } from "@quieter/orpc/errors";
import { toast } from "@quieter/ui/toast";
import * as Sentry from "@sentry/react";

type ActionErrorCopy = { confirmationGuidance?: string; fallback?: string };

export const describeActionError = (
  error: unknown,
  {
    confirmationGuidance,
    fallback = "Something went wrong. Please try again.",
  }: ActionErrorCopy = {}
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
        candidate.status >= 400 &&
        candidate.status < 500 &&
        typeof candidate.message === "string" &&
        candidate.message.trim().length > 0
      ) {
        return { expected: true, message: candidate.message };
      }
      if (
        candidate.status === 503 &&
        current instanceof ORPCError &&
        current.code === "MAIL_PROVIDER_UNAVAILABLE" &&
        mailProviderUnavailableErrorDataSchema.safeParse(current.data).success
      ) {
        return {
          expected: true,
          message: `Gmail is temporarily unavailable. ${confirmationGuidance ?? "Try again shortly."}`,
        };
      }
      break;
    }
    current = candidate.cause;
  }
  return { expected: false, message: confirmationGuidance ?? fallback };
};

export const toastError = (
  error: unknown,
  {
    boundary,
    report = true,
    ...copy
  }: ActionErrorCopy & { boundary?: string; report?: boolean } = {}
) => {
  const { expected, message } = describeActionError(error, copy);
  if (report && !expected && !isExpectedClientError(error)) {
    Sentry.captureException(
      error,
      ...(boundary === undefined ? [] : [{ tags: { boundary } }])
    );
  }
  toast.error(message);
};

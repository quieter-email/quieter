import { isExpectedClientError } from "@quieter/app/lib/client-error-reporting";
import { getMailProviderUnavailableData } from "@quieter/app/lib/orpc-errors";
import { toast } from "@quieter/ui/toast";
import type { ToastOptions } from "@quieter/ui/toast";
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
      if (getMailProviderUnavailableData(current) !== null) {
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

export const reportActionError = (
  error: unknown,
  { boundary, operation }: { boundary?: string; operation?: string } = {}
) => {
  if (
    (error instanceof DOMException && error.name === "AbortError") ||
    isExpectedClientError(error) ||
    describeActionError(error).expected
  ) {
    return;
  }
  Sentry.captureException(
    error,
    ...(boundary === undefined ? [] : [{ tags: { boundary, operation } }])
  );
};

export const toastError = (
  error: unknown,
  {
    boundary,
    report = true,
    toastOptions,
    ...copy
  }: ActionErrorCopy & {
    boundary?: string;
    report?: boolean;
    toastOptions?: ToastOptions;
  } = {}
) => {
  const { message } = describeActionError(error, copy);
  if (report) {
    reportActionError(error, { boundary });
  }
  if (toastOptions === undefined) {
    toast.error(message);
  } else {
    toast.error(message, toastOptions);
  }
};

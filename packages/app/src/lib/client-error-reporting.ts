import { isDeploymentAssetError } from "@quieter/app/lib/deployment-errors";

const GMAIL_REAUTHORIZATION_MESSAGE =
  "Google access needs to be reconnected for this mailbox.";
const MAILBOX_SCOPE_REPAIR_REQUIRED = "MAILBOX_SCOPE_REPAIR_REQUIRED";

type ErrorLike = {
  cause?: unknown;
  code?: unknown;
  message?: unknown;
};

type SentryEventLike = {
  exception?: {
    values?: { value?: string }[];
  };
  message?: string;
};

export const isExpectedClientError = (error: unknown): boolean => {
  let current = error;
  const visited = new Set<unknown>();

  while (
    current !== null &&
    current !== undefined &&
    typeof current === "object" &&
    !visited.has(current)
  ) {
    visited.add(current);
    const candidate = current as ErrorLike;
    if (
      candidate.code === MAILBOX_SCOPE_REPAIR_REQUIRED ||
      candidate.code === "DEPLOYMENT_RETIRED" ||
      candidate.message === GMAIL_REAUTHORIZATION_MESSAGE
    ) {
      return true;
    }
    current = candidate.cause;
  }

  return false;
};

export const isDeploymentAssetErrorReport = (
  event: SentryEventLike,
  originalException: unknown
) =>
  isDeploymentAssetError(originalException) ||
  isDeploymentAssetError({ message: event.message }) ||
  event.exception?.values?.some(({ value }) =>
    isDeploymentAssetError({ message: value })
  ) === true;

export const isExpectedClientErrorReport = (
  event: SentryEventLike,
  originalException: unknown
) =>
  isExpectedClientError(originalException) ||
  event.message === GMAIL_REAUTHORIZATION_MESSAGE ||
  event.exception?.values?.some(
    ({ value }) => value === GMAIL_REAUTHORIZATION_MESSAGE
  ) === true;

export const shouldDiscardClientError = (
  event: SentryEventLike,
  originalException: unknown
) =>
  isExpectedClientErrorReport(event, originalException) ||
  isDeploymentAssetErrorReport(event, originalException);

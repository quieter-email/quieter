import { ORPCError } from "@orpc/client";
import { mailProviderUnavailableErrorDataSchema } from "@quieter/orpc/errors";
import type { MailboxScopeRepairRequiredErrorData } from "@quieter/orpc/errors";

import { isDeploymentRetiredError } from "./deployment-errors";

type OrpcErrorLike = {
  code?: unknown;
  data?: unknown;
  status?: unknown;
};

export const isNonTransientClientError = (error: unknown) => {
  if (isDeploymentRetiredError(error)) {
    return false;
  }
  if (
    typeof error !== "object" ||
    error === null ||
    !("status" in error) ||
    typeof error.status !== "number"
  ) {
    return false;
  }
  const { status } = error;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
};

export const getBlockingQueryError = <E extends object>({
  data,
  error,
}: {
  data: unknown;
  error: E | null;
}) => {
  if (!error || data === null || data === undefined) {
    return error;
  }
  return isNonTransientClientError(error) ? error : null;
};

export const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message.trim() !== ""
    ? error.message
    : fallback;

/**
 * Rethrows a client API failure so its HTTP status survives for toastError;
 * plain Error conversions would otherwise downgrade every server message to
 * the generic fallback.
 */
export const rethrowClassified = (
  error: { message?: unknown; status?: unknown },
  fallback: string
): never => {
  const message =
    typeof error.message === "string" && error.message.trim() !== ""
      ? error.message
      : fallback;
  throw Object.assign(
    new Error(message),
    typeof error.status === "number" ? { status: error.status } : {}
  );
};

export const isMailboxScopeRepairRequiredError = (
  error: unknown
): error is Error & { data: MailboxScopeRepairRequiredErrorData } => {
  if (error === null || error === undefined || typeof error !== "object") {
    return false;
  }

  const candidate = error as OrpcErrorLike;
  if (candidate.code !== "MAILBOX_SCOPE_REPAIR_REQUIRED") {
    return false;
  }

  const { data } = candidate;
  return (
    data !== null &&
    data !== undefined &&
    typeof data === "object" &&
    typeof (data as Partial<MailboxScopeRepairRequiredErrorData>).mailboxId ===
      "string" &&
    typeof (data as Partial<MailboxScopeRepairRequiredErrorData>)
      .emailAddress === "string"
  );
};

/**
 * A blocked recipient is a recipient problem, not a temporary outage, so the
 * composer keeps the draft and points at the recipient fields instead.
 */
export const isSuppressedRecipientError = (error: unknown) => {
  if (error === null || error === undefined || typeof error !== "object") {
    return false;
  }

  const candidate = error as OrpcErrorLike;
  return candidate.code === "UNPROCESSABLE_CONTENT" || candidate.status === 422;
};

export const getMailProviderUnavailableData = (error: unknown) => {
  if (
    !(error instanceof ORPCError) ||
    error.code !== "MAIL_PROVIDER_UNAVAILABLE" ||
    error.status !== 503
  ) {
    return null;
  }
  const parsed = mailProviderUnavailableErrorDataSchema.safeParse(error.data);
  return parsed.success ? parsed.data : null;
};

export const shouldRetryOrpcError = (failureCount: number, error: unknown) => {
  if (isMailboxScopeRepairRequiredError(error)) {
    return false;
  }
  if (error === null || error === undefined || typeof error !== "object") {
    return failureCount < 1;
  }

  const candidate = error as OrpcErrorLike;
  if (
    candidate.code === "NOT_FOUND" ||
    candidate.code === "MAIL_PROVIDER_UNAVAILABLE"
  ) {
    return false;
  }
  if (typeof candidate.status === "number" && candidate.status < 500) {
    return false;
  }

  return failureCount < 1;
};

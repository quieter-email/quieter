import { ORPCError } from "@orpc/server";
import { GmailApiError, isGmailRateLimitedError } from "@quieter/gmail";
import { StagingRecipientError } from "@quieter/mail/staging-recipients";

const invalidRecipientFields = new Map([
  ["Invalid To header", "To"],
  ["Invalid Cc header", "Cc"],
  ["Invalid Bcc header", "Bcc"],
]);

export const classifyGmailRequestError = (
  error: unknown,
  {
    headers,
    automaticRetry = false,
  }: { headers?: Headers; automaticRetry?: boolean } = {}
) => {
  if (error instanceof StagingRecipientError) {
    return new ORPCError("FORBIDDEN", {
      data: { sendRejected: true },
      message: error.message,
    });
  }
  if (!(error instanceof GmailApiError)) {
    return null;
  }
  const retryAfter =
    error.retryAfterMs === undefined
      ? undefined
      : Math.max(1, Math.ceil(error.retryAfterMs / 1000));
  if (error.status >= 500) {
    if (retryAfter !== undefined) {
      headers?.set("retry-after", String(retryAfter));
    }
    return new ORPCError("MAIL_PROVIDER_UNAVAILABLE", {
      cause: new Error(`Gmail returned HTTP ${error.status}.`),
      data: { provider: "gmail", retryAfter },
      message: automaticRetry
        ? "Gmail is temporarily unavailable. Retrying automatically."
        : "Gmail is temporarily unavailable. Try again shortly.",
      status: 503,
    });
  }
  if (isGmailRateLimitedError(error)) {
    const retryDelay = retryAfter ?? 1;
    headers?.set("retry-after", String(retryDelay));
    let reason = "Gmail is limiting requests.";
    let retry = "Wait a bit and try again.";
    if (error.googleReason === "dailylimitexceeded") {
      reason = "Quieter reached Gmail's daily request limit.";
      retry = "Try again later.";
    } else if (
      error.status === 429 &&
      error.message.includes("(Mail sending)")
    ) {
      reason = "Gmail's sending limit was reached.";
      retry = "Try sending again later.";
    } else if (
      error.status === 429 &&
      error.message.includes("Too many concurrent requests for user")
    ) {
      reason = "Gmail is handling too many requests for this mailbox at once.";
    }
    return new ORPCError("RATE_LIMITED", {
      data: { provider: "gmail", retryAfter: retryDelay },
      message: `${reason} ${automaticRetry ? "Retrying automatically." : retry}`,
      status: 429,
    });
  }
  if (error.status === 401) {
    return new ORPCError("FORBIDDEN", {
      message:
        "Gmail couldn't confirm access to this mailbox. Try again in a moment.",
    });
  }
  if (error.status === 403) {
    let message = "Gmail didn't allow this action.";
    if (error.googleReason === "domainpolicy") {
      message =
        "Your organization doesn't allow Quieter to access Gmail. Contact your administrator.";
    } else if (error.googleReason === "insufficientpermissions") {
      message = "Gmail hasn't granted the permissions needed for this action.";
    }
    return new ORPCError("FORBIDDEN", { message });
  }
  if (error.status === 404) {
    return new ORPCError("NOT_FOUND", {
      message: "Gmail couldn't find this item. Refresh and try again.",
    });
  }
  if (error.status === 400 && error.googleReason === "invalidargument") {
    const field = invalidRecipientFields.get(error.message);
    if (field !== undefined) {
      return new ORPCError("BAD_REQUEST", {
        message: `Check the ${field} field. One or more recipient addresses are invalid.`,
      });
    }
  }
  return null;
};

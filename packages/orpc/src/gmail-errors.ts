import { ORPCError } from "@orpc/server";
import { GmailApiError, isGmailRateLimitedError } from "@quieter/gmail";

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
      data: { provider: "gmail", retryAfter },
      message: automaticRetry
        ? "Gmail is temporarily unavailable. The bulk action will retry automatically."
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
      reason = "Gmail’s daily request limit was reached.";
      retry = "Try again later.";
    } else if (
      error.status === 429 &&
      error.message.includes("(Mail sending)")
    ) {
      reason = "Gmail’s sending limit was reached.";
      retry = "Try sending again later.";
    } else if (
      error.status === 429 &&
      error.message.includes("Too many concurrent requests for user")
    ) {
      reason = "Gmail is handling too many requests for this mailbox at once.";
    }
    return new ORPCError("RATE_LIMITED", {
      data: { provider: "gmail", retryAfter: retryDelay },
      message: `${reason} ${automaticRetry ? "The bulk action will retry automatically." : retry}`,
      status: 429,
    });
  }
  if (error.status === 401) {
    return new ORPCError("FORBIDDEN", {
      message:
        "Gmail couldn’t verify your mailbox access. Reconnect your mailbox.",
    });
  }
  if (error.status === 403) {
    let message = "Gmail denied permission for this action.";
    if (error.googleReason === "domainpolicy") {
      message =
        "Your organization blocks this app from accessing Gmail. Contact your administrator.";
    } else if (error.googleReason === "insufficientpermissions") {
      message =
        "Gmail permissions are missing. Reconnect your mailbox and grant access.";
    }
    return new ORPCError("FORBIDDEN", { message });
  }
  if (error.status === 404) {
    return new ORPCError("NOT_FOUND", {
      message: "Gmail couldn’t find this item. Refresh and try again.",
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

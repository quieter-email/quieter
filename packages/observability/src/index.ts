export type ErrorContext = Readonly<
  Record<string, boolean | number | string | undefined>
>;

export type ErrorReporter = (error: unknown, context: ErrorContext) => void;

export type ReportedEvent = {
  breadcrumbs?: unknown;
  contexts?: unknown;
  exception?: { values?: { type?: string; value?: unknown }[] };
  extra?: unknown;
  message?: unknown;
  request?: unknown;
  tags?: Record<string, unknown>;
  transaction?: unknown;
  user?: unknown;
};

let errorReporter: ErrorReporter | null = null;

export const configureErrorReporter = (reporter: ErrorReporter): void => {
  errorReporter = reporter;
};

export const reportError = (
  error: unknown,
  context: ErrorContext = {}
): void => {
  try {
    errorReporter?.(error, context);
  } catch {
    // oxlint-disable-next-line no-console -- Keep the original failure visible without disabling future reports.
    console.error("Error reporting failed");
  }
};

const databaseQueryMessagePattern = /failed query:/iu;
const databaseQueryMessage = "Database query failed.";
const gmailReauthorizationMessage =
  "Google access needs to be reconnected for this mailbox.";
const mailboxScopeRepairRequired = "MAILBOX_SCOPE_REPAIR_REQUIRED";
const structuredOutputErrorNames = new Set([
  "AI_NoObjectGeneratedError",
  "AI_JSONParseError",
  "AI_TypeValidationError",
]);
const structuredOutputErrorMessage = "Structured response generation failed.";

const isErrorLike = (
  value: unknown
): value is {
  cause?: unknown;
  code?: unknown;
  message?: unknown;
  name?: unknown;
} => typeof value === "object" && value !== null;

const errorTypes = new Set([
  "AbortError",
  "AggregateError",
  "APICallError",
  "APIError",
  "AI_APICallError",
  "AI_NoOutputGeneratedError",
  "AI_RetryError",
  ...structuredOutputErrorNames,
  "DOMException",
  "DrizzleQueryError",
  "Error",
  "EvalError",
  "GmailApiError",
  "GmailServiceError",
  "ORPCError",
  "PostgresError",
  "RangeError",
  "ReferenceError",
  "RequestError",
  "RetryError",
  "SyntaxError",
  "TimeoutError",
  "TypeError",
  "URIError",
  "ZodError",
]);

const connectionCodes = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
]);

export const getErrorTags = (error: unknown, context: ErrorContext = {}) => {
  const tags: Record<string, string | boolean | number> = {};
  for (const key of [
    "boundary",
    "category",
    "failure",
    "handler",
    "indexKind",
    "model",
    "operation",
    "phase",
    "provider",
    "runtime",
    "stage",
  ] as const) {
    const value = context[key];
    if (typeof value === "string" && /^[\w][\w.:/-]{0,99}$/u.test(value)) {
      tags[key] = value;
    }
  }
  if (
    typeof context.route === "string" &&
    /^(?:[a-z-]+|\/(?:gmail|internal|mail)\/[a-z/-]+)$/u.test(context.route)
  ) {
    tags.route = context.route;
  }
  for (const key of [
    "budgetSeconds",
    "captureSeconds",
    "elapsedSeconds",
    "observationCount",
    "readSeconds",
    "requestLength",
    "status",
    "statusCode",
  ] as const) {
    const value = context[key];
    if (
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
    ) {
      tags[key] = value;
    }
  }
  if (typeof context.retryable === "boolean") {
    tags.retryable = context.retryable;
  }
  if (
    typeof context.sqlState === "string" &&
    /^[0-9A-Z]{5}$/u.test(context.sqlState)
  ) {
    tags.sqlState = context.sqlState;
  }
  if (
    typeof context.errorType === "string" &&
    errorTypes.has(context.errorType)
  ) {
    tags.errorType = context.errorType;
  }

  let current = error;
  const seen = new Set<unknown>();
  while (isErrorLike(current) && !seen.has(current) && seen.size < 8) {
    seen.add(current);
    if (
      context.errorType === undefined &&
      typeof current.name === "string" &&
      errorTypes.has(current.name)
    ) {
      tags.errorType = current.name;
    }
    const status: unknown =
      Reflect.get(current, "statusCode") ?? Reflect.get(current, "status");
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      status >= 400 &&
      status <= 599
    ) {
      tags.statusCode ??= status;
    }
    const retryable: unknown =
      Reflect.get(current, "isRetryable") ?? Reflect.get(current, "retryable");
    if (typeof retryable === "boolean") {
      tags.retryable ??= retryable;
    }
    if (typeof current.code === "string") {
      if (
        current.name === "PostgresError" &&
        /^[0-9A-Z]{5}$/u.test(current.code)
      ) {
        tags.sqlState = current.code;
      } else if (connectionCodes.has(current.code)) {
        tags.connectionCode = current.code;
      }
    }
    if (current.message === "Egress connection severed outside of Hyperdrive") {
      tags.connectionCode = "HYPERDRIVE_DISCONNECT";
    } else if (current.message === "Network connection lost.") {
      tags.connectionCode = "NETWORK_DISCONNECT";
    }
    current =
      ("lastError" in current ? current.lastError : undefined) ?? current.cause;
  }
  return tags;
};

const isExpectedReportedError = (error: unknown, event: ReportedEvent) => {
  let current: unknown = error;
  const visited = new Set<unknown>();

  while (isErrorLike(current) && !visited.has(current)) {
    visited.add(current);
    if (
      current.code === mailboxScopeRepairRequired ||
      current.message === gmailReauthorizationMessage
    ) {
      return true;
    }
    current = current.cause;
  }

  return (
    event.message === gmailReauthorizationMessage ||
    event.exception?.values?.some(
      ({ value }) => value === gmailReauthorizationMessage
    ) === true
  );
};

// Database errors embed SQL and parameter values, which can include mailbox
// addresses and message identifiers. Only sanitized failures leave the process.
export const prepareReportedEvent = <Event extends ReportedEvent>(
  event: Event,
  originalException: unknown
): Event | null => {
  if (isExpectedReportedError(originalException, event)) {
    return null;
  }

  let redactStructuredOutput =
    event.exception?.values?.some(
      ({ type }) => type !== undefined && structuredOutputErrorNames.has(type)
    ) === true;
  let current = originalException;
  const visited = new Set<unknown>();
  while (isErrorLike(current) && !visited.has(current)) {
    visited.add(current);
    if (
      typeof current.name === "string" &&
      structuredOutputErrorNames.has(current.name)
    ) {
      redactStructuredOutput = true;
      break;
    }
    current = current.cause;
  }

  event.tags = { ...getErrorTags(originalException), ...event.tags };
  delete event.breadcrumbs;
  delete event.contexts;
  delete event.extra;
  delete event.request;
  delete event.transaction;
  delete event.user;

  const reported = event as ReportedEvent;
  // Authentication providers can include submitted credentials in errors and nested causes.
  if (event.tags.boundary === "auth") {
    delete reported.message;
    for (const exception of reported.exception?.values ?? []) {
      exception.value = "Authentication service failed.";
      if (exception.type !== undefined && !errorTypes.has(exception.type)) {
        exception.type = "Error";
      }
    }
    return event;
  }
  if (redactStructuredOutput && reported.message !== undefined) {
    reported.message = structuredOutputErrorMessage;
  } else if (
    typeof reported.message === "string" &&
    databaseQueryMessagePattern.test(reported.message)
  ) {
    reported.message = databaseQueryMessage;
  }
  for (const exception of reported.exception?.values ?? []) {
    if (redactStructuredOutput && exception.value !== undefined) {
      exception.value = structuredOutputErrorMessage;
    } else if (
      typeof exception.value === "string" &&
      databaseQueryMessagePattern.test(exception.value)
    ) {
      exception.value = databaseQueryMessage;
    }
  }

  return event;
};

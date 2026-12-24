import { serverEnv } from "@quieter/env/server";
import {
  configureErrorReporter,
  prepareReportedEvent,
} from "@quieter/observability";
import * as Sentry from "@sentry/node";

const enabled =
  serverEnv.NODE_ENV !== "development" &&
  serverEnv.SENTRY_DSN !== null &&
  serverEnv.SENTRY_DSN !== undefined &&
  serverEnv.SENTRY_DSN !== "";

if (enabled) {
  Sentry.init({
    beforeSend: (event, hint) =>
      prepareReportedEvent(event, hint.originalException),
    dsn: serverEnv.SENTRY_DSN,
    environment:
      serverEnv.SENTRY_ENVIRONMENT ??
      serverEnv.QUIETER_DEPLOYMENT_ENV ??
      serverEnv.NODE_ENV,
    maxBreadcrumbs: 0,
    tracesSampleRate: 0,
  });
}

export const reportAwsError = (error: unknown, handler: string) => {
  if (enabled) {
    Sentry.withScope((scope) => {
      scope.setTag("handler", handler);
      scope.setTag("runtime", "aws-lambda");
      scope.setTag(
        "failure",
        error instanceof SyntaxError ? "syntax" : "handler"
      );
      Sentry.captureException(new Error(handler));
    });
  }
};

export const flushAwsErrors = async () => {
  if (!enabled) {
    return;
  }
  try {
    if (await Sentry.flush(2000)) {
      return;
    }
  } catch {
    // A transport failure must not change the Lambda result.
  }
  // oxlint-disable-next-line no-console -- Sentry transport itself is unavailable.
  console.error("AWS Sentry flush failed or timed out");
};

export const withSentry =
  <Arguments extends unknown[], Result>(
    handlerName: string,
    handler: (...args: Arguments) => Promise<Result>
  ) =>
  async (...args: Arguments) => {
    try {
      return await handler(...args);
    } catch (error) {
      reportAwsError(error, handlerName);
      throw error;
    } finally {
      await flushAwsErrors();
    }
  };

configureErrorReporter((_error, context) => {
  if (!enabled) {
    return;
  }
  Sentry.withScope((scope) => {
    scope.setTag(
      "handler",
      typeof context.handler === "string" ? context.handler : "application"
    );
    scope.setTag("runtime", "aws-lambda");
    if (typeof context.status === "number") {
      scope.setTag("status", context.status);
    }
    if (typeof context.operation === "string") {
      scope.setTag("operation", context.operation);
    }
    Sentry.captureException(
      new Error(
        typeof context.operation === "string"
          ? context.operation
          : "AWS application error"
      )
    );
  });
});

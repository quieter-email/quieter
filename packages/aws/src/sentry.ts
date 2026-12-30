import { serverEnv } from "@quieter/env/server";
import {
  configureErrorReporter,
  getErrorTags,
  prepareReportedEvent,
  reportError,
} from "@quieter/observability";
import type { ErrorContext } from "@quieter/observability";
import * as Sentry from "@sentry/node";

const enabled =
  serverEnv.NODE_ENV !== "development" &&
  serverEnv.SENTRY_DSN !== null &&
  serverEnv.SENTRY_DSN !== undefined &&
  serverEnv.SENTRY_DSN !== "";

const sourceFrames = (error: unknown): Sentry.StackFrame[] => {
  if (!(error instanceof Error) || typeof error.stack !== "string") {
    return [];
  }
  // Multiline provider and parse errors can contain lines that look like frames.
  const header = error.message ? `${error.name}: ${error.message}` : error.name;
  if (!error.stack.startsWith(`${header}\n`)) {
    return [];
  }
  return Sentry.defaultStackParser(error.stack.slice(header.length)).flatMap(
    ({ filename, function: name, lineno, colno, in_app }) => {
      const file = filename?.split("/").at(-1);
      if (!file || !/^[\w.-]+\.[cm]?[jt]s$/u.test(file)) {
        return [];
      }
      return [
        {
          colno,
          filename: file,
          function: name && /^[\w.$<> ]+$/u.test(name) ? name : undefined,
          in_app,
          lineno,
        },
      ];
    }
  );
};

const describeFailure = (error: unknown, context?: ErrorContext) => {
  const tags = getErrorTags(error, context);
  if (error instanceof Error && "$metadata" in error) {
    const metadata = error.$metadata;
    if (
      typeof metadata === "object" &&
      metadata !== null &&
      "httpStatusCode" in metadata
    ) {
      const status = metadata.httpStatusCode;
      if (
        typeof status === "number" &&
        Number.isInteger(status) &&
        status >= 400 &&
        status <= 599
      ) {
        tags.statusCode ??= status;
      }
    }
  }
  const label = tags.operation ?? tags.handler;
  return {
    frames: sourceFrames(error),
    message: typeof label === "string" ? label : "AWS application error",
    tags,
  };
};

const reports = new WeakMap<Error, ReturnType<typeof describeFailure>>();

if (enabled) {
  Sentry.init({
    beforeSend(event, { originalException }) {
      if (prepareReportedEvent(event, originalException) === null) {
        return null;
      }
      const report =
        originalException instanceof Error
          ? reports.get(originalException)
          : undefined;
      const { frames, message, tags } =
        report ?? describeFailure(originalException);
      return {
        environment: event.environment,
        event_id: event.event_id,
        exception: {
          values: [
            {
              stacktrace: { frames },
              type:
                typeof tags.errorType === "string" ? tags.errorType : "Error",
              value: message,
            },
          ],
        },
        level: event.level,
        platform: event.platform,
        release: event.release,
        tags: { ...tags, runtime: "aws-lambda" },
        timestamp: event.timestamp,
        type: undefined,
      };
    },
    dsn: serverEnv.SENTRY_DSN,
    environment:
      serverEnv.SENTRY_ENVIRONMENT ??
      serverEnv.QUIETER_DEPLOYMENT_ENV ??
      serverEnv.NODE_ENV,
    // Dedupe runs before beforeSend restores the distinct record failure locations.
    integrations: (defaults) =>
      defaults.filter(({ name }) => name !== "Dedupe"),
    maxBreadcrumbs: 0,
    tracesSampleRate: 0,
  });
}

configureErrorReporter((error, context) => {
  if (!enabled || prepareReportedEvent({}, error) === null) {
    return;
  }
  const failure = describeFailure(error, context);
  const report = new Error(failure.message);
  reports.set(report, failure);
  Sentry.captureException(report);
});

export const reportAwsError = (error: unknown, handler: string) => {
  reportError(error, {
    failure: error instanceof SyntaxError ? "syntax" : "handler",
    handler,
  });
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

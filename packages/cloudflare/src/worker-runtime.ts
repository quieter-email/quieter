import {
  configureErrorReporter,
  reportError as reportWorkerError,
  getErrorTags,
  prepareReportedEvent,
} from "@quieter/observability";
import * as Sentry from "@sentry/cloudflare";
import { z } from "zod";

export { reportError as reportWorkerError } from "@quieter/observability";

export const runScheduledJob = async <Args extends unknown[], Result>(
  operation: string,
  run: (...args: Args) => Promise<Result>,
  ...args: Args
) => {
  const startedAt = performance.now();
  try {
    return await run(...args);
  } catch (error) {
    reportWorkerError(error, {
      category: "mail_maintenance_error",
      elapsedSeconds: Math.floor((performance.now() - startedAt) / 1000),
      operation,
      route: "scheduled",
    });
    throw error;
  }
};

const runtimeReportError = globalThis as typeof globalThis & {
  reportError?: (error: unknown) => void;
};

const linkedSecretSchema = z.object({ value: z.string().min(1) });

// oxlint-disable-next-line promise/prefer-await-to-callbacks -- Configures the synchronous reporter hook.
configureErrorReporter((error, context) => {
  if (Sentry.getClient()?.getDsn()) {
    Sentry.captureException(error, { tags: getErrorTags(error, context) });
  } else {
    runtimeReportError.reportError?.(error);
  }
});

export const readLinkedSecret = (value: string) =>
  linkedSecretSchema.parse(JSON.parse(value)).value;

export const readOptionalLinkedSecret = (value: string | undefined) =>
  value === undefined || value === ""
    ? undefined
    : linkedSecretSchema.safeParse(JSON.parse(value)).data?.value;

export const sentryOptions = (
  runtimeEnv: unknown
): Sentry.CloudflareOptions => {
  const bindings =
    typeof runtimeEnv === "object" && runtimeEnv !== null ? runtimeEnv : {};
  const dsnBinding =
    "SST_RESOURCE_SentryDsn" in bindings &&
    typeof bindings.SST_RESOURCE_SentryDsn === "string"
      ? bindings.SST_RESOURCE_SentryDsn
      : undefined;
  const environment =
    "SENTRY_ENVIRONMENT" in bindings &&
    typeof bindings.SENTRY_ENVIRONMENT === "string"
      ? bindings.SENTRY_ENVIRONMENT
      : undefined;

  return {
    beforeSend: (event, hint) =>
      prepareReportedEvent(event, hint.originalException),
    dataCollection: {
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      httpBodies: [],
      httpHeaders: { request: false, response: false },
      stackFrameVariables: false,
      urlQueryParams: false,
      userInfo: false,
    },
    dsn:
      "SENTRY_DSN" in bindings &&
      typeof bindings.SENTRY_DSN === "string" &&
      bindings.SENTRY_DSN !== ""
        ? bindings.SENTRY_DSN
        : readOptionalLinkedSecret(dsnBinding),
    enableDedupe: false,
    environment,
    initialScope: { tags: { runtime: "cloudflare" } },
    sendClientReports: false,
  };
};

export const withSentryReporting = <Handler extends ExportedHandler<Env>>(
  handler: Handler
): Handler =>
  Sentry.withSentry<Env, unknown, unknown, Handler>(sentryOptions, handler);

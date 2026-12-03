import { withRequestDatabaseClient } from "@quieter/database/client";
import { withDocumentSecurityHeaders } from "@quieter/env/http";
import {
  configureErrorReporter,
  prepareReportedEvent,
} from "@quieter/observability";
import {
  getRequestRateLimit,
  tooManyApiRequests,
  withApiRateLimitHeaders,
} from "@quieter/orpc/http-rate-limits";
import * as Sentry from "@sentry/cloudflare";

import { reportWorkerError, withSentryReporting } from "../worker-runtime";

export const withPublicWorkerReporting = <Handler extends ExportedHandler<Env>>(
  handler: Handler
) => {
  // oxlint-disable-next-line promise/prefer-await-to-callbacks -- The error reporter runs synchronously.
  configureErrorReporter((error, context) => {
    if (prepareReportedEvent({}, error) === null) {
      return;
    }
    const boundary = context.boundary ?? context.operation ?? "public-worker";
    // oxlint-disable-next-line no-console -- Keep request payloads and database errors out of deployment logs.
    console.error({
      boundary,
      errorType: error instanceof Error ? error.name : typeof error,
      event: "public.worker.error",
    });
    Sentry.captureException(error, { tags: { boundary } });
  });
  return withSentryReporting(handler);
};

export const reportServerError = (error: unknown, boundary: string) => {
  reportWorkerError(error, { boundary });
};

export const withPublicWorkerRequest = async (
  request: Request,
  ctx: Pick<ExecutionContext, "waitUntil">,
  handler: () => Response | Promise<Response>
) => {
  try {
    const response = await withRequestDatabaseClient(
      async () => {
        const limit = await getRequestRateLimit(request);
        if (limit !== null && !limit.result.allowed) {
          return tooManyApiRequests(limit);
        }
        const handled = await handler();
        return limit === null
          ? handled
          : withApiRateLimitHeaders(handled, limit.policy, limit.result);
      },
      {
        defer: (task) => {
          ctx.waitUntil(task);
        },
      }
    );
    return withDocumentSecurityHeaders(response);
  } catch (error) {
    reportServerError(error, "public-worker");
    return withDocumentSecurityHeaders(
      Response.json(
        { code: "request_failed", error: "Request failed" },
        { status: 500 }
      )
    );
  }
};

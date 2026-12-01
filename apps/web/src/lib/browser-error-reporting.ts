import {
  isDeploymentAssetErrorReport,
  isExpectedClientErrorReport,
} from "@quieter/app/lib/client-error-reporting";
import { DEPLOYMENT_ASSET_PREFIX } from "@quieter/env/deployment";
import { makeFetchTransport } from "@sentry/react";
import type { BrowserOptions, ErrorEvent } from "@sentry/react";

import { checkForDeploymentUpdate } from "./stale-deployment";

const browserErrorTypes = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

const bundledScriptUrl = (file: string | undefined): string | undefined => {
  if (file === undefined) {
    return undefined;
  }
  const { origin } = window.location;
  const url = URL.parse(file, origin);
  const assets = `${DEPLOYMENT_ASSET_PREFIX}${__QUIETER_BUILD_ID__}/assets/`;
  if (
    url?.origin === origin &&
    url.pathname.startsWith(assets) &&
    /^[\w.-]+-[\w-]{8,}\.js$/u.test(url.pathname.slice(assets.length))
  ) {
    return `${origin}${url.pathname}`;
  }
  return undefined;
};

export const createBrowserErrorReporting = (
  getRouteId: () => string | undefined
): BrowserOptions => {
  const approvedEvents = new WeakMap<object, ErrorEvent>();
  return {
    beforeBreadcrumb: () => null,
    beforeSend: async (event, hint) => {
      const { originalException } = hint;
      if (isExpectedClientErrorReport(event, originalException)) {
        return null;
      }
      const route = getRouteId();
      const assetStatus = isDeploymentAssetErrorReport(event, originalException)
        ? await checkForDeploymentUpdate()
        : undefined;
      if (assetStatus === "retired") {
        return null;
      }

      const exceptions = event.exception?.values?.map((exception) => ({
        stacktrace: {
          frames: exception.stacktrace?.frames?.flatMap(
            ({ abs_path, colno, filename, lineno }) => {
              const file = bundledScriptUrl(abs_path ?? filename);
              return file === undefined
                ? []
                : [{ colno, filename: file, in_app: true, lineno }];
            }
          ),
        },
        type:
          exception.type !== undefined && browserErrorTypes.has(exception.type)
            ? exception.type
            : "Error",
        value: "Browser error",
      }));
      const images = event.debug_meta?.images?.flatMap((image) => {
        const code_file = bundledScriptUrl(image.code_file);
        return image.type === "sourcemap" &&
          code_file !== undefined &&
          /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(image.debug_id)
          ? [{ code_file, debug_id: image.debug_id, type: image.type }]
          : [];
      });
      const report: ErrorEvent = {
        debug_meta: { images },
        environment: import.meta.env.MODE,
        event_id: event.event_id,
        exception: {
          values:
            assetStatus === undefined
              ? exceptions
              : [
                  {
                    type: "DeploymentAssetError",
                    value: "Page asset failed to load",
                  },
                ],
        },
        message:
          exceptions === undefined && assetStatus === undefined
            ? "Browser error"
            : undefined,
        platform: "javascript",
        release: __QUIETER_BUILD_ID__,
        tags: { assetStatus, route },
        timestamp: event.timestamp,
        type: undefined,
      };
      approvedEvents.set(report, report);
      return report;
    },
    dataCollection: {
      cookies: false,
      httpBodies: [],
      httpHeaders: false,
      stackFrameVariables: false,
      urlQueryParams: false,
      userInfo: false,
    },
    integrations: (defaults) =>
      defaults.filter(
        ({ name }) =>
          name !== "Breadcrumbs" &&
          name !== "BrowserSession" &&
          name !== "HttpContext"
      ),
    sendClientReports: false,
    tracesSampleRate: 0,
    transport: (options) => {
      const transport = makeFetchTransport({
        ...options,
        fetchOptions: { credentials: "omit", referrerPolicy: "no-referrer" },
      });
      return {
        flush: async (timeout) => await transport.flush(timeout),
        send: async (envelope) => {
          // SDK internal errors can bypass beforeSend. Only send processed error items.
          const [headers, [item]] = envelope;
          const payload = item?.[1];
          if (
            item?.[0].type !== "event" ||
            payload === null ||
            typeof payload !== "object"
          ) {
            return {};
          }
          const report = approvedEvents.get(payload);
          if (report?.event_id === undefined) {
            return {};
          }
          return await transport.send([
            {
              dsn: headers.dsn,
              event_id: report.event_id,
              sent_at: new Date().toISOString(),
            },
            [[{ type: "event" }, report]],
          ]);
        },
      };
    },
  };
};

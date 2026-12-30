import {
  isDeploymentAssetErrorReport,
  isExpectedClientErrorReport,
} from "@quieter/app/lib/client-error-reporting";
import { captureReactException, init, makeFetchTransport } from "@sentry/react";
import type { BrowserOptions, ErrorEvent } from "@sentry/react";
import type { ErrorInfo } from "react";

import { clientEnv } from "../env";
import { isQueryOperation } from "./query-operations";

const browserErrorTypes = new Set([
  "AbortError",
  "DOMException",
  "Error",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "ORPCError",
  "QuotaExceededError",
  "SecurityError",
  "TimeoutError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

const describeFailure = (message = "") => {
  const invariant = /^Minified React error #(?<code>\d{1,4})\b/u.exec(message);
  if (invariant?.groups) {
    return `React error #${invariant.groups.code}`;
  }
  if (
    /^(?:Failed to fetch$|Load failed$|NetworkError when attempting to fetch resource|Network request failed$)/iu.test(
      message
    )
  ) {
    return "Network request failed";
  }
  if (
    /^(?:Cannot read propert|Cannot set propert|undefined is not an object|null is not an object)/iu.test(
      message
    )
  ) {
    return "Missing object";
  }
  if (/is not a function\b/u.test(message)) {
    return "Not callable";
  }
  if (
    /^(?:Maximum call stack size exceeded|too much recursion)/iu.test(message)
  ) {
    return "Stack overflow";
  }
  if (
    /^(?:Unexpected token|JSON.parse:|Unexpected end of JSON)/u.test(message)
  ) {
    return "Parse failure";
  }
  if (/^Failed to execute '(?:removeChild|insertBefore)'/u.test(message)) {
    return "DOM tree changed";
  }
  return "Browser error";
};

type BrowserReportingOptions = {
  assets?: string;
  checkDeployment?: () => Promise<
    "current" | "compatible" | "retired" | "unknown"
  >;
  getRouteId?: () => string | undefined;
  release?: string;
  runtime: "web" | "site" | "desktop" | "docs" | "ui" | "shaders";
};

let readRouterRoute: (() => string | undefined) | undefined;

export const setBrowserRouteReader = (read: () => string | undefined) => {
  readRouterRoute = read;
};

const createBrowserErrorReporting = ({
  assets = "/assets/",
  checkDeployment,
  getRouteId,
  release,
  runtime,
}: BrowserReportingOptions): BrowserOptions => {
  const bundledScriptUrl = (file: string | undefined) => {
    if (!file) {
      return null;
    }
    const { protocol, host } = window.location;
    const url = URL.parse(file, window.location.href);
    if (
      url?.protocol === protocol &&
      url.host === host &&
      url.pathname.startsWith(assets) &&
      /^[\w.-]+-[\w-]{8,}\.js$/u.test(url.pathname.slice(assets.length))
    ) {
      return `${protocol}//${host}${url.pathname}`;
    }
    return null;
  };
  const approvedEvents = new WeakMap<object, ErrorEvent>();
  return {
    beforeBreadcrumb: () => null,
    beforeSend: async (event, hint) => {
      const { originalException } = hint;
      if (isExpectedClientErrorReport(event, originalException)) {
        return null;
      }
      const route = (getRouteId ?? readRouterRoute)?.();
      const assetStatus = isDeploymentAssetErrorReport(event, originalException)
        ? ((await checkDeployment?.()) ?? "unknown")
        : undefined;
      if (assetStatus === "retired") {
        return null;
      }

      const label = event.tags?.boundary;
      const boundary =
        typeof label === "string" && /^[a-z][a-z-]{1,63}$/u.test(label)
          ? label
          : undefined;
      const operation = isQueryOperation(event.tags?.operation)
        ? event.tags.operation
        : undefined;
      const mechanism = event.exception?.values?.at(-1)?.mechanism;
      const mechanismType =
        mechanism?.type &&
        /^(?:generic|auto\.[a-zA-Z_.]{1,90})$/u.test(mechanism.type)
          ? mechanism.type
          : undefined;
      const handled =
        boundary === "react-uncaught" ? false : mechanism?.handled;
      const status =
        originalException instanceof Error && "status" in originalException
          ? originalException.status
          : undefined;
      const exceptions = event.exception?.values?.map((exception) => ({
        mechanism:
          exception.mechanism === mechanism && mechanismType
            ? { handled, type: mechanismType }
            : undefined,
        stacktrace: {
          frames: exception.stacktrace?.frames?.flatMap(
            ({ abs_path, colno, filename, lineno }) => {
              const file = bundledScriptUrl(abs_path ?? filename);
              return file === null
                ? []
                : [{ colno, filename: file, in_app: true, lineno }];
            }
          ),
        },
        type:
          exception.type !== undefined && browserErrorTypes.has(exception.type)
            ? exception.type
            : "Error",
        value: describeFailure(exception.value),
      }));
      const images = event.debug_meta?.images?.flatMap((image) => {
        const code_file = bundledScriptUrl(image.code_file);
        return image.type === "sourcemap" &&
          code_file !== null &&
          /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(image.debug_id)
          ? [{ code_file, debug_id: image.debug_id, type: image.type }]
          : [];
      });
      const hasStack =
        exceptions?.some(
          ({ stacktrace }) => (stacktrace.frames?.length ?? 0) > 0
        ) === true;
      const hadFrames =
        event.exception?.values?.some(
          ({ stacktrace }) => (stacktrace?.frames?.length ?? 0) > 0
        ) === true;
      const absentStack = hadFrames ? "filtered" : "missing";
      const primary = exceptions?.at(-1);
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
        fingerprint:
          !hasStack && primary && assetStatus === undefined
            ? [
                runtime,
                route ?? "startup",
                operation ?? boundary ?? mechanismType ?? "unknown",
                primary.type,
                primary.value,
              ]
            : undefined,
        message:
          exceptions === undefined && assetStatus === undefined
            ? "Browser error"
            : undefined,
        platform: "javascript",
        release,
        tags: {
          assetStatus,
          boundary,
          handled,
          mechanism: mechanismType,
          online: navigator.onLine,
          operation,
          route,
          runtime,
          stack: hasStack ? "bundled" : absentStack,
          statusCode:
            typeof status === "number" &&
            Number.isInteger(status) &&
            status >= 400 &&
            status <= 599
              ? status
              : undefined,
          visibility: document.visibilityState,
        },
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
          name !== "Dedupe" &&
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

const enabled =
  Boolean(clientEnv.VITE_SENTRY_DSN) &&
  (!import.meta.env.DEV || clientEnv.VITE_QUIETER_LOCAL_TELEMETRY === "true");
export const initBrowserReporting = (options: BrowserReportingOptions) => {
  if (!enabled) {
    return;
  }
  init({
    ...createBrowserErrorReporting(options),
    dsn: clientEnv.VITE_SENTRY_DSN,
  });
};

const reactHandler =
  (boundary: string) => (error: unknown, info: ErrorInfo) => {
    captureReactException(error, info, { tags: { boundary } });
  };

export const reactErrorHandlers = enabled
  ? {
      onCaughtError: reactHandler("react-caught"),
      onRecoverableError: reactHandler("react-recoverable"),
      onUncaughtError: reactHandler("react-uncaught"),
    }
  : undefined;

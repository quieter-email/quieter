import { ORPCError } from "@orpc/server";
import {
  ACCOUNT_API_PATH,
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  rejectApiCompatibility,
} from "@quieter/mail/public-api";

import { controlDiscoveryInputSchema, controlErrorSchema } from "./contracts";
import { createControlReadRuntime } from "./runtime";
import type { ControlReadRuntime, ControlRequestContext } from "./runtime";
import { controlFailure, readControlJson } from "./transport";

export const handleControlHttpRequest = async (
  request: Request,
  options: {
    reportError?: (error: Error) => void;
    runtime?: ControlReadRuntime;
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  } = {}
): Promise<Response> => {
  const headers = new Headers({
    [API_VERSION_HEADER]: API_COMPATIBILITY_DATE,
    "cache-control": "private, no-store",
  });
  const context: ControlRequestContext = {
    headers: new Headers(request.headers),
    responseHeaders: headers,
    scheduleBackgroundTask: options.scheduleBackgroundTask,
    signal: request.signal,
  };
  try {
    request.signal.throwIfAborted();
    if (rejectApiCompatibility(request.headers) !== null) {
      return Response.json(
        controlErrorSchema.parse({
          error: {
            code: "BAD_REQUEST",
            message: `Send the ${API_VERSION_HEADER} header set to ${API_COMPATIBILITY_DATE}.`,
          },
        }),
        { headers, status: 400 }
      );
    }
    const { pathname } = new URL(request.url);
    const relativePath = pathname.startsWith(`${ACCOUNT_API_PATH}/`)
      ? pathname.slice(ACCOUNT_API_PATH.length + 1)
      : "";
    if (request.method !== "POST") {
      headers.set("allow", "POST");
      return Response.json(
        controlErrorSchema.parse({
          error: {
            code: "BAD_REQUEST",
            message: "This request method is not supported.",
          },
        }),
        { headers, status: 405 }
      );
    }
    const executor = options.runtime ?? createControlReadRuntime();
    const body = await readControlJson(request);
    if (pathname === `${ACCOUNT_API_PATH}/capabilities`) {
      const target = controlDiscoveryInputSchema.safeParse(body);
      if (!target.success) {
        throw new ORPCError("BAD_REQUEST");
      }
      return Response.json(
        await executor.discover({ context, target: target.data }),
        { headers }
      );
    }
    return Response.json(
      await executor.execute({
        context,
        operation: relativePath,
        parameters: body,
      }),
      { headers }
    );
  } catch (error) {
    const failure = controlFailure({
      context,
      error,
      reportError: options.reportError,
    });
    return Response.json(controlErrorSchema.parse({ error: failure.error }), {
      headers,
      status: failure.status,
    });
  }
};

import { ORPCError } from "@orpc/server";

import type { ControlApplicationRuntime } from "./application-runtime";
import { controlDiscoveryInputSchema, controlErrorSchema } from "./contracts";
import {
  CONTROL_REVIEW_HEADER,
  CONTROL_REVIEW_INTENT,
  controlMutationActionSchema,
  controlMutationPrepareSchema,
} from "./mutation-contracts";
import {
  CONTROL_API_PATH,
  CONTROL_API_VERSION,
  CONTROL_API_VERSION_HEADER,
} from "./openapi";
import type { ControlReadRuntime, ControlRequestContext } from "./runtime";
import { controlFailure, readControlJson } from "./transport";

const mutationActions = new Map<string, "review" | "cancel" | "approve">([
  ["mutations/review", "review"],
  ["mutations/cancel", "cancel"],
  ["reviews/approve", "approve"],
]);
export const handleControlHttpRequest = async (
  request: Request,
  options: {
    reportError?: (error: Error) => void;
    runtime?: ControlReadRuntime | ControlApplicationRuntime;
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  } = {}
): Promise<Response> => {
  const headers = new Headers({
    [CONTROL_API_VERSION_HEADER]: CONTROL_API_VERSION,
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
    if (
      request.headers.get(CONTROL_API_VERSION_HEADER)?.trim() !==
      CONTROL_API_VERSION
    ) {
      throw new ORPCError("BAD_REQUEST");
    }
    const url = new URL(request.url);
    const { pathname } = url;
    let executor = options.runtime;
    if (executor === undefined) {
      const { createControlApplicationRuntime } =
        await import("./application-runtime");
      executor = createControlApplicationRuntime();
    }
    const relativePath = pathname.startsWith(`${CONTROL_API_PATH}/`)
      ? pathname.slice(CONTROL_API_PATH.length + 1)
      : "";
    const mutationAction = mutationActions.get(relativePath);
    const expectedMethod =
      pathname === `${CONTROL_API_PATH}/openapi` ? "GET" : "POST";
    if (request.method !== expectedMethod) {
      headers.set("allow", expectedMethod);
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
    if (pathname === `${CONTROL_API_PATH}/openapi`) {
      return Response.json(await executor.openApi(context), { headers });
    }
    if (
      relativePath === "mutations/prepare" ||
      relativePath === "organization.settings.update" ||
      mutationAction !== undefined
    ) {
      const origin = request.headers.get("origin");
      if (origin !== null && origin !== url.origin) {
        throw new ORPCError("FORBIDDEN");
      }
      if (
        mutationAction === "approve" &&
        (origin !== url.origin ||
          request.headers.get("sec-fetch-site") !== "same-origin" ||
          request.headers.get(CONTROL_REVIEW_HEADER) !== CONTROL_REVIEW_INTENT)
      ) {
        throw new ORPCError("FORBIDDEN");
      }
    }
    const body = await readControlJson(request);
    if (relativePath === "mutations/prepare") {
      if (!("prepare" in executor)) {
        throw new ORPCError("UNSUPPORTED_OPERATION");
      }
      const parameters = controlMutationPrepareSchema.safeParse(body);
      if (!parameters.success) {
        throw new ORPCError("BAD_REQUEST");
      }
      return Response.json(
        await executor.prepare({ context, parameters: parameters.data }),
        { headers }
      );
    }
    if (mutationAction !== undefined) {
      if (!("review" in executor)) {
        throw new ORPCError("UNSUPPORTED_OPERATION");
      }
      const parameters = controlMutationActionSchema.safeParse(body);
      if (!parameters.success) {
        throw new ORPCError("BAD_REQUEST");
      }
      return Response.json(
        await executor[mutationAction]({ context, id: parameters.data.id }),
        { headers }
      );
    }
    if (pathname === `${CONTROL_API_PATH}/capabilities`) {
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

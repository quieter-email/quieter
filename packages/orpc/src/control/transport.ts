import { ORPCError } from "@orpc/server";

import type { ControlRequestContext } from "./runtime";

export const maxControlRequestBytes = 64 * 1024;

const publicFailures = {
  BAD_REQUEST: { message: "Invalid management request.", status: 400 },
  CANCELLED: { message: "The request was cancelled.", status: 499 },
  CONFLICT: {
    message: "The request conflicts with the current state. Try again.",
    status: 409,
  },
  FORBIDDEN: {
    message: "You do not have access to this operation.",
    status: 403,
  },
  NOT_FOUND: {
    message: "The requested resource is not available.",
    status: 404,
  },
  RATE_LIMITED: {
    message: "Too many requests. Try again shortly.",
    status: 429,
  },
  REAUTHENTICATION_REQUIRED: {
    message: "Reconnect the selected account to continue.",
    status: 401,
  },
  UNAUTHORIZED: {
    message: "Sign in or reconnect the selected account to continue.",
    status: 401,
  },
  UNSUPPORTED_OPERATION: {
    message: "This management operation is not available.",
    status: 404,
  },
};

export const controlFailure = (input: {
  context: ControlRequestContext;
  error: unknown;
  reportError?: (error: Error) => void;
}) => {
  let code: unknown =
    input.error instanceof ORPCError ? input.error.code : undefined;
  const providerUnavailable = code === "MAIL_PROVIDER_UNAVAILABLE";
  if (input.context.signal?.aborted === true) {
    code = "CANCELLED";
  } else if (code === "TOO_MANY_REQUESTS" || providerUnavailable) {
    code = "RATE_LIMITED";
  } else if (code === "MAILBOX_SCOPE_REPAIR_REQUIRED") {
    code = "REAUTHENTICATION_REQUIRED";
  }
  const expected = Object.entries(publicFailures).find(
    ([candidate]) => candidate === code
  );
  if (expected !== undefined) {
    const [publicCode, failure] = expected;
    const retry = Number(input.context.responseHeaders?.get("retry-after"));
    const retryAfterMs =
      input.context.responseHeaders?.has("retry-after") === true &&
      Number.isFinite(retry) &&
      retry >= 0
        ? Math.ceil(retry * 1000)
        : undefined;
    const status =
      input.error instanceof ORPCError &&
      (input.error.status === 413 ||
        input.error.status === 415 ||
        input.error.code === "MAILBOX_SCOPE_REPAIR_REQUIRED")
        ? input.error.status
        : failure.status;
    let { message } = failure;
    if (
      input.error instanceof ORPCError &&
      input.error.code === "MAILBOX_SCOPE_REPAIR_REQUIRED"
    ) {
      message =
        "Open Quieter to restore access to the selected mailbox, then try again.";
    } else if (providerUnavailable && publicCode === "RATE_LIMITED") {
      message =
        "The mail service is temporarily unavailable. Try again shortly.";
    }
    return {
      error: {
        code: publicCode,
        message,
        retryAfterMs,
      },
      status,
    };
  }
  input.reportError?.(new Error("Unexpected account API request failure."));
  return {
    error: {
      code: "INTERNAL_ERROR",
      message: "The request failed. Try again shortly.",
    },
    status: 500,
  };
};

export const readControlJson = async (request: Request): Promise<unknown> => {
  if (
    request.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    throw new ORPCError("BAD_REQUEST", { status: 415 });
  }
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > maxControlRequestBytes
  ) {
    throw new ORPCError("BAD_REQUEST", { status: 413 });
  }
  if (request.body === null) {
    throw new ORPCError("BAD_REQUEST");
  }
  const reader = request.body.getReader();
  const cancelRead = () => {
    // oxlint-disable-next-line promise/prefer-await-to-then, eslint/no-empty-function -- Abort cleanup must not replace the request cancellation.
    void reader.cancel().catch(() => {});
  };
  request.signal.addEventListener("abort", cancelRead, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      request.signal.throwIfAborted();
      const { done, value } = await reader.read();
      request.signal.throwIfAborted();
      if (done) {
        break;
      }
      length += value.byteLength;
      if (length > maxControlRequestBytes) {
        await reader.cancel();
        throw new ORPCError("BAD_REQUEST", { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    request.signal.removeEventListener("abort", cancelRead);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const body: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    return body;
  } catch {
    throw new ORPCError("BAD_REQUEST");
  }
};

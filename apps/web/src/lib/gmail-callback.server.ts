import { ORPCError } from "@orpc/server";
import { setCookie } from "@tanstack/react-start/server";

import { reportServerError } from "./server-error-reporting";

export const reportGmailCallbackError = (
  error: unknown,
  requestUrl?: string
) => {
  if (
    error instanceof ORPCError &&
    (error.code === "BAD_REQUEST" ||
      error.code === "CONFLICT" ||
      error.code === "FORBIDDEN" ||
      error.code === "UNAUTHORIZED")
  ) {
    if (requestUrl === undefined) {
      return;
    }
    setCookie(
      "gmail-callback-error",
      JSON.stringify({
        message: error.message,
        status: error.status,
      }),
      {
        httpOnly: true,
        maxAge: 120,
        path: "/",
        sameSite: "lax",
        secure: new URL(requestUrl).protocol === "https:",
      }
    );
  } else {
    reportServerError(error, "gmail-oauth-callback");
  }
};

import { ORPCError } from "@orpc/server";
import { setCookie } from "@tanstack/react-start/server";

import {
  GMAIL_SIGN_IN_ERROR_COOKIE,
  GMAIL_SIGN_IN_RESULT_COOKIE,
} from "./gmail-sign-in-cookies";
import { reportServerError } from "./server-error-reporting";

export const reportGmailCallbackError = (
  error: unknown,
  requestUrl: string,
  flow?: "sign-in"
) => {
  const secure = new URL(requestUrl).protocol === "https:";
  if (flow === "sign-in") {
    setCookie(GMAIL_SIGN_IN_RESULT_COOKIE, "error", {
      maxAge: 120,
      path: "/",
      sameSite: "lax",
      secure,
    });
  }
  if (
    error instanceof ORPCError &&
    (error.code === "BAD_REQUEST" ||
      error.code === "CONFLICT" ||
      error.code === "FORBIDDEN" ||
      error.code === "UNAUTHORIZED")
  ) {
    setCookie(
      flow === "sign-in" ? GMAIL_SIGN_IN_ERROR_COOKIE : "gmail-callback-error",
      JSON.stringify({
        message: error.message,
        status: error.status,
      }),
      {
        httpOnly: true,
        maxAge: 120,
        path: "/",
        sameSite: "lax",
        secure,
      }
    );
  } else {
    reportServerError(error, "gmail-oauth-callback");
  }
};

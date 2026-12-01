import { createServerFn } from "@tanstack/react-start";
import {
  deleteCookie,
  getCookie,
  setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";

import {
  GMAIL_SIGN_IN_ERROR_COOKIE,
  GMAIL_SIGN_IN_RESULT_COOKIE,
} from "./gmail-sign-in-cookies";

const readGmailCallbackError = (cookieName: string) => {
  setResponseHeader("Cache-Control", "no-store");
  const value = getCookie(cookieName);
  deleteCookie(cookieName, { path: "/" });
  if (!value) {
    return null;
  }
  try {
    const parsed = z
      .object({
        message: z.string().min(1).max(1024),
        status: z.union([
          z.literal(400),
          z.literal(401),
          z.literal(403),
          z.literal(409),
        ]),
      })
      .safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const getGmailCallbackError = createServerFn({ method: "GET" }).handler(
  () => readGmailCallbackError("gmail-callback-error")
);

export const getGmailSignInError = createServerFn({ method: "POST" }).handler(
  () => {
    const failed = getCookie(GMAIL_SIGN_IN_RESULT_COOKIE) === "error";
    deleteCookie(GMAIL_SIGN_IN_RESULT_COOKIE, { path: "/" });
    const error = readGmailCallbackError(GMAIL_SIGN_IN_ERROR_COOKIE);
    return { error, failed };
  }
);

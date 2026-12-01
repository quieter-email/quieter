import { getSettingsReturnTo } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { GOOGLE_MAILBOX_SIGN_IN_CALLBACK } from "@quieter/auth/google-scopes";
import { createFileRoute } from "@tanstack/react-router";
import { deleteCookie } from "@tanstack/react-start/server";

import { reportGmailCallbackError } from "#/lib/gmail-callback.server";
import { GOOGLE_MAILBOX_STATE_PREFIX } from "#/lib/google-mailbox-sign-in.server";

const redirectWithStatus = (
  requestUrl: string,
  returnTo: string,
  status: "connected" | "error",
  mailboxId?: string
) => {
  const redirectUrl = new URL(returnTo, requestUrl);
  if (
    status === "connected" &&
    mailboxId !== undefined &&
    mailboxId !== "" &&
    redirectUrl.pathname === "/" &&
    redirectUrl.search === "" &&
    redirectUrl.hash === ""
  ) {
    redirectUrl.searchParams.set("gmailLink", "complete");
    redirectUrl.searchParams.set("mailboxId", mailboxId);
  } else {
    redirectUrl.searchParams.set("gmail", status);
  }
  return Response.redirect(redirectUrl, 302);
};

export const Route = createFileRoute("/api/gmail/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        deleteCookie("gmail-callback-error", { path: "/" });
        if (state?.startsWith(GOOGLE_MAILBOX_STATE_PREFIX) === true) {
          // Use the registered Gmail redirect URI while running Better Auth's
          // session and desktop handoff hooks for this callback.
          const { auth } = await import("@quieter/auth");
          url.pathname = `/api/auth${GOOGLE_MAILBOX_SIGN_IN_CALLBACK}`;
          return await auth.handler(new Request(url, request));
        }

        let failureReturnTo = getSettingsReturnTo();
        try {
          const { completeGmailOAuth, getGmailOAuthCallbackContext } =
            await import("@quieter/orpc/mailbox");
          if (state) {
            const context = await getGmailOAuthCallbackContext({
              headers: request.headers,
              state,
            });
            if (context !== null) {
              failureReturnTo = context.returnTo;
            }
          }
          if (!code || !state || url.searchParams.has("error")) {
            return redirectWithStatus(request.url, failureReturnTo, "error");
          }
          const result = await completeGmailOAuth({
            code,
            headers: request.headers,
            state,
          });
          return redirectWithStatus(
            request.url,
            result.returnTo,
            "connected",
            result.mailboxId
          );
        } catch (error) {
          reportGmailCallbackError(error, request.url);
          return redirectWithStatus(request.url, failureReturnTo, "error");
        }
      },
    },
  },
});

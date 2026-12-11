import { ORPCError } from "@orpc/server";
import { getSettingsReturnTo } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { GOOGLE_MAILBOX_SIGN_IN_CALLBACK } from "@quieter/auth/google-scopes";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { createFileRoute } from "@tanstack/react-router";
import { deleteCookie } from "@tanstack/react-start/server";

import { reportGmailCallbackError } from "#/lib/gmail-callback.server";
import { GOOGLE_MAILBOX_STATE_PREFIX } from "#/lib/google-mailbox-sign-in.server";

const redirectWithStatus = (
  requestUrl: string,
  returnTo: string,
  status:
    | "already_connected"
    | "calendar_connected"
    | "calendar_error"
    | "calendar_permission_required"
    | "connected"
    | "error",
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

        const recordSetupResult = async (
          returnTo: string,
          result: ConnectionResult
        ) => {
          if (returnTo.startsWith("/desktop/setup?")) {
            const { recordDesktopSetupResult } =
              await import("@quieter/orpc/desktop-setup");
            await recordDesktopSetupResult(request.headers, returnTo, result);
          }
        };
        let failureReturnTo = getSettingsReturnTo();
        let failureStatus: "calendar_error" | "error" = "error";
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
              if (context.capability === "calendar") {
                failureStatus = "calendar_error";
              }
            }
          }
          if (!code || !state || url.searchParams.has("error")) {
            if (url.searchParams.get("error") === "access_denied") {
              reportGmailCallbackError(
                new ORPCError("BAD_REQUEST", {
                  message: "Gmail connection canceled.",
                }),
                request.url
              );
            }
            await recordSetupResult(
              failureReturnTo,
              url.searchParams.get("error") === "access_denied"
                ? "canceled"
                : "error"
            );
            return redirectWithStatus(
              request.url,
              failureReturnTo,
              failureStatus
            );
          }
          const result = await completeGmailOAuth({
            code,
            headers: request.headers,
            state,
          });
          await recordSetupResult(
            result.returnTo,
            result.status === "calendar_permission_required"
              ? "missing_permission"
              : "connected"
          );
          return redirectWithStatus(
            request.url,
            result.returnTo,
            result.status,
            result.mailboxId
          );
        } catch (error) {
          reportGmailCallbackError(error, request.url);
          await recordSetupResult(failureReturnTo, "error");
          return redirectWithStatus(
            request.url,
            failureReturnTo,
            failureStatus
          );
        }
      },
    },
  },
});

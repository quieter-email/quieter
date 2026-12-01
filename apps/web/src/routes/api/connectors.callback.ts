import { ORPCError } from "@orpc/server";
import { connectionResult } from "@quieter/orpc/desktop-setup-contracts";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { createFileRoute } from "@tanstack/react-router";

import { reportServerError } from "#/lib/server-error-reporting";

export const Route = createFileRoute("/api/connectors/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const providerError = url.searchParams.get("error");
        let returnTo = "/settings?tab=connectors";
        let status: ConnectionResult = "expired";
        try {
          if (state) {
            const { completeConnectorOAuth, getConnectorOAuthCallbackContext } =
              await import("@quieter/orpc/connectors");
            const canceled = !code || providerError !== null;
            const context = await getConnectorOAuthCallbackContext({
              consume: canceled,
              headers: request.headers,
              state,
            });
            if (context) {
              ({ returnTo } = context);
              if (!context.expired) {
                if (canceled) {
                  if (providerError === "access_denied") {
                    status = "canceled";
                  } else if (
                    providerError === "invalid_scope" ||
                    providerError === "consent_required"
                  ) {
                    status = "missing_permission";
                  } else {
                    status = "error";
                  }
                } else {
                  const result = await completeConnectorOAuth({
                    code,
                    headers: request.headers,
                    state,
                  });
                  status = result.result;
                }
              }
            }
          }
        } catch (error) {
          const known = connectionResult.safeParse(
            error instanceof ORPCError ? error.data : undefined
          );
          status = known.data ?? "error";
          if (!known.success) {
            reportServerError(error, "connector-oauth-callback");
          }
        }
        const { recordDesktopSetupResult } =
          await import("@quieter/orpc/desktop-setup");
        await recordDesktopSetupResult(request.headers, returnTo, status);
        const redirectUrl = new URL(returnTo, request.url);
        redirectUrl.searchParams.set("connector", status);
        return Response.redirect(redirectUrl, 302);
      },
    },
  },
});

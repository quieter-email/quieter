import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";
import { connectionResult } from "@quieter/orpc/desktop-setup-contracts";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { createFileRoute } from "@tanstack/react-router";

import { reportServerError } from "#/lib/server-error-reporting";

export const Route = createFileRoute("/api/connectors/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (serverEnv.QUIETER_SELF_HOSTED === true) {
          return new Response(null, { status: 404 });
        }
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const providerError = url.searchParams.get("error");
        let returnTo = "/settings?tab=connectors";
        let status: ConnectionResult = "expired";
        const {
          claimConnectorOAuthCallback,
          completeConnectorOAuth,
          createConnectorOAuthRetry,
        } = await import("@quieter/orpc/connectors");
        let attempt: Awaited<ReturnType<typeof claimConnectorOAuthCallback>> =
          null;
        try {
          if (state) {
            attempt = await claimConnectorOAuthCallback({
              headers: request.headers,
              state,
            });
            if (attempt) {
              ({ returnTo } = attempt);
              if (attempt.expiresAt > new Date()) {
                if (!code || providerError !== null) {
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
                    attempt,
                    code,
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
        if (attempt && status !== "connected" && status !== "refreshed") {
          try {
            const retry = await createConnectorOAuthRetry(attempt);
            if (retry !== null) {
              redirectUrl.searchParams.set("connectorRetry", retry);
            }
          } catch (error) {
            reportServerError(error, "connector-oauth-retry");
          }
        }
        return Response.redirect(redirectUrl, 302);
      },
    },
  },
});

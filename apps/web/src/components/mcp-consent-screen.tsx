"use client";

import { AuthLayout } from "@quieter/app/components/auth-layout";
import {
  ConnectionPermissions,
  useConnectionPermissions,
} from "@quieter/app/components/connection-permissions";
import { signOutWebSession } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { appFetch } from "@quieter/app/runtime";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { useMutation } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { z } from "zod";

import type { getMcpConsent } from "#/lib/mcp-oauth.functions";

const routeApi = getRouteApi("/_app/oauth/consent");
const consentResponseSchema = z.object({ url: z.string().min(1) });
const consentErrorSchema = z.object({ message: z.string().min(1) });

type Consent = NonNullable<
  Awaited<ReturnType<typeof getMcpConsent>>["consent"]
>;

const McpConsentForm = ({ consent }: { consent: Consent }) => {
  const { email, sessionId, userId } = routeApi.useLoaderData();
  const search = routeApi.useSearch();
  const loginHref = `/oauth/login?${new URLSearchParams(search)}`;
  const permissions = useConnectionPermissions(
    consent.access,
    consent.mailboxes,
    consent.mailOnly
  );
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- The page leaves for the connecting app after a decision.
  const decisionMutation = useMutation({
    mutationFn: async (accept: boolean) => {
      const response = await appFetch("/api/auth/oauth2/consent", {
        body: JSON.stringify({
          accept,
          access: accept ? permissions.value : undefined,
          expectedUserId: userId,
          oauth_query: consent.query,
        }),
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        method: "POST",
      });
      if (response.status === 400 || response.status === 409) {
        const error = consentErrorSchema.safeParse(
          await response.json().catch(() => null)
        );
        if (error.success) {
          throw Object.assign(new Error(error.data.message), {
            status: response.status,
          });
        }
      }
      if (!response.ok) {
        throw new Error("Could not finish connecting the app.");
      }
      return consentResponseSchema.parse(await response.json()).url;
    },
    mutationKey: ["auth", "mcp", "consent"],
    onError: (error) => {
      toastError(error, {
        boundary: "mcp-consent",
        fallback: "Could not finish. Start again from the app.",
      });
    },
    onSuccess: (url) => {
      window.location.assign(url);
    },
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Signing out clears every cached query.
  const switchAccountMutation = useMutation({
    mutationFn: signOutWebSession,
    mutationKey: ["auth", "mcp", "switch-account"],
    onError: (error) => {
      toastError(error, { boundary: "mcp-switch-account" });
    },
    onSuccess: (deviceCleanup) => {
      window.location.assign(
        deviceCleanup === "unavailable"
          ? `${loginHref}&deviceCleanup=unavailable`
          : loginHref
      );
    },
  });

  const isBusy =
    decisionMutation.isPending ||
    decisionMutation.isSuccess ||
    switchAccountMutation.isPending;
  return (
    <AuthLayout title={`Connect ${consent.clientName}?`}>
      <p className="mt-4 text-center text-body text-muted-fg">
        Signed in as {email}
      </p>
      <div className="mt-6">
        <ConnectionPermissions fields={permissions.fields} isBusy={isBusy} />
      </div>
      <p className="mt-4 text-caption text-muted-fg">
        Unverified app. Only continue if you started this. You will go to{" "}
        <span className="font-medium wrap-anywhere text-fg">
          {consent.destination}
        </span>{" "}
        and stay connected until you{" "}
        {consent.staysConnected ? "disconnect it in settings" : "sign out"}.
      </p>
      <ActionFooter className="mt-6">
        <Button
          disabled={isBusy}
          onClick={() => {
            decisionMutation.mutate(false);
          }}
          type="button"
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          disabled={isBusy}
          onClick={() => {
            decisionMutation.mutate(true);
          }}
          type="button"
        >
          Connect
        </Button>
      </ActionFooter>
      <Button
        className="mt-3"
        disabled={isBusy}
        fullWidth
        onClick={() => {
          switchAccountMutation.mutate(sessionId);
        }}
        type="button"
        variant="ghost"
      >
        Use another account
      </Button>
    </AuthLayout>
  );
};

export const McpConsentScreen = () => {
  const { consent } = routeApi.useLoaderData();
  return consent === null ? (
    <AuthLayout title="This request expired">
      <p className="mt-4 text-center text-body text-muted-fg">
        Start connecting again from the app you were using.
      </p>
    </AuthLayout>
  ) : (
    <McpConsentForm consent={consent} key={consent.query} />
  );
};

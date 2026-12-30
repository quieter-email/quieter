import { AuthLayout } from "@quieter/app/components/auth-layout";
import { appName } from "@quieter/app/env";
import { signOutWebSession } from "@quieter/app/lib/auth";
import { connectionResultMessage } from "@quieter/app/lib/connectors-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button, LinkButton } from "@quieter/ui/button";
import { Text } from "@quieter/ui/text";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import {
  desktopSetupSearch,
  inspectSetup,
  redeemSetup,
} from "#/lib/desktop-setup.functions";

const DesktopSetupScreen = () => {
  const { setup, user } = Route.useLoaderData();
  const { ticket } = Route.useSearch();
  const returnTo = ticket
    ? `/desktop/setup?ticket=${ticket}`
    : "/desktop/setup";
  const start = useMutation({
    mutationFn: async () => {
      if (!ticket) {
        return null;
      }
      return await redeemSetup({ data: ticket });
    },
    onSuccess: (started) => {
      if (started) {
        window.location.assign(started.authorizationUrl);
      } else {
        window.location.reload();
      }
    },
    onError: (error) => {
      toastError(error, { boundary: "desktop-setup" });
    },
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Sign-out clears only the captured session's queries.
  const switchAccount = useMutation({
    mutationFn: signOutWebSession,
    onSuccess: (deviceCleanup) => {
      const search = new URLSearchParams({ returnTo });
      if (deviceCleanup === "unavailable") {
        search.set("deviceCleanup", deviceCleanup);
      }
      window.location.assign(`/auth?${search}`);
    },
    onError: (error) => {
      toastError(error, { boundary: "desktop-setup-switch-account" });
    },
  });

  return (
    <AuthLayout
      title={
        setup.status === "ready"
          ? `Connect ${setup.provider}`
          : "Finish connecting your account"
      }
    >
      <div className="mt-8 grid gap-3">
        {setup.status === "sign_in" && (
          <>
            <Text tone="muted">
              Sign in with the same {appName} account you use in the desktop
              app.
            </Text>
            <LinkButton search={{ returnTo }} to="/auth">
              Sign in
            </LinkButton>
          </>
        )}
        {setup.status === "wrong_user" && (
          <>
            <Text tone="muted">
              This browser is signed in as {setup.email}. Switch to the{" "}
              {appName}
              account you use in the desktop app.
            </Text>
            <Button
              disabled={user === null}
              onClick={() => {
                if (user !== null) {
                  switchAccount.mutate(user.sessionId);
                }
              }}
              pending={switchAccount.isPending}
            >
              Switch {appName} account
            </Button>
          </>
        )}
        {setup.status === "ready" && (
          <>
            <Text tone="muted">
              Continue as {setup.email}. When you finish, return to the desktop
              app.
            </Text>
            {start.isError ? (
              <Text tone="destructive">
                Could not start setup. Return to the desktop app and choose
                Connect again.
              </Text>
            ) : (
              <Button
                onClick={() => {
                  start.mutate();
                }}
                pending={start.isPending}
              >
                Continue
              </Button>
            )}
          </>
        )}
        {setup.status !== "ready" &&
          setup.status !== "sign_in" &&
          setup.status !== "wrong_user" && (
            <>
              <Text tone="muted">
                {setup.status === "pending"
                  ? "Setup is still open in your browser."
                  : connectionResultMessage[setup.status]}
              </Text>
              <Text tone="muted">
                {setup.status === "connected" || setup.status === "refreshed"
                  ? "You can close this tab and return to the desktop app."
                  : "Return to the desktop app and choose Connect again to start fresh."}
              </Text>
            </>
          )}
      </div>
    </AuthLayout>
  );
};

export const Route = createFileRoute("/_app/desktop/setup")({
  validateSearch: zodValidator(desktopSetupSearch),
  loaderDeps: ({ search }) => search,
  ssr: "data-only",
  loader: async ({ deps }) => {
    const [setup, user] = await Promise.all([
      inspectSetup({ data: deps }),
      getSessionUser(),
    ]);
    return { setup, user };
  },
  head: () => ({
    meta: [
      { title: `Connect an account to ${appName} desktop` },
      { content: "noindex, nofollow", name: "robots" },
      { content: "no-referrer", name: "referrer" },
    ],
  }),
  headers: () => ({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  }),
  component: DesktopSetupScreen,
});

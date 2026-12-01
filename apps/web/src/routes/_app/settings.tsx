import { SettingsLoadingPage } from "@quieter/app/features/settings/components/settings-loading-page";
import { settingsSearchSchema } from "@quieter/app/route-search";
import { loadAuthorizedSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import { getGmailCallbackError } from "#/lib/gmail-callback-result.functions";

const SettingsPendingPage = () => {
  const { tab } = Route.useSearch();
  return <SettingsLoadingPage tab={tab} />;
};

export const Route = createFileRoute("/_app/settings")({
  validateSearch: zodValidator(settingsSearchSchema),
  loaderDeps: ({ search }) => ({
    billing: search.billing,
    checkoutId: search.checkoutId,
    gmail: search.gmail,
    invitationId: search.invitationId,
  }),
  ssr: "data-only",
  loader: async ({ deps, location }) => {
    const user = await loadAuthorizedSessionUser(getSessionUser, {
      revalidate: true,
    });

    const invitationReturnTo =
      deps.invitationId === undefined ? undefined : location.href;
    if (!user) {
      if (invitationReturnTo !== undefined) {
        throw redirect({
          search: { returnTo: invitationReturnTo },
          to: "/auth",
        });
      }
      throw redirect({
        search: { returnTo: location.href },
        to: "/auth",
      });
    }

    if (user.needsOnboarding) {
      throw redirect({
        search:
          deps.billing === undefined
            ? { returnTo: location.href }
            : {
                billing: deps.billing,
                checkoutId: deps.checkoutId,
                returnTo: invitationReturnTo,
                step: 2,
              },
        to: "/onboarding",
      });
    }

    return {
      gmailError: deps.gmail === "error" ? await getGmailCallbackError() : null,
      user,
    };
  },
  pendingMs: 0,
  pendingComponent: SettingsPendingPage,
});

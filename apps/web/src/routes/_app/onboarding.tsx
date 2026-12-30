import { AuthPendingPage } from "@quieter/app/components/loading-page";
import { OnboardingScreen } from "@quieter/app/features/onboarding/components/onboarding-screen";
import { onboardingSearchSchema } from "@quieter/app/route-search";
import { loadFreshSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import { getGmailCallbackError } from "#/lib/gmail-callback-result.functions";

export const Route = createFileRoute("/_app/onboarding")({
  component: OnboardingScreen,
  validateSearch: zodValidator(onboardingSearchSchema),
  loaderDeps: ({ search }) => ({
    gmail: search.gmail,
    billing: search.billing,
    checkoutId: search.checkoutId,
    returnTo: search.returnTo,
  }),
  ssr: "data-only",
  loader: async ({ deps, location }) => {
    const user = await loadFreshSessionUser(getSessionUser);

    if (!user) {
      throw redirect({
        search: { returnTo: location.href },
        to: "/auth",
      });
    }

    if (!user.needsOnboarding) {
      if (deps.billing !== undefined || deps.gmail !== undefined) {
        throw redirect({
          search: {
            billing: deps.billing,
            checkoutId: deps.checkoutId,
            gmail: deps.gmail,
            settings: {
              tab: deps.billing === undefined ? "mailboxes" : "billing",
            },
          },
          to: "/",
        });
      }
      throw redirect({ href: deps.returnTo ?? "/" });
    }

    return {
      gmailError: deps.gmail === "error" ? await getGmailCallbackError() : null,
      user,
    };
  },
  head: () => ({
    meta: [{ title: "Welcome to quieter" }],
  }),
  // Clearing a returned billing or Gmail result reloads this route. The open
  // step stays up meanwhile. The first load still uses the pending page.
  pendingMs: Infinity,
  pendingComponent: AuthPendingPage,
});

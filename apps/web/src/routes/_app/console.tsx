import { LoadingPage } from "@quieter/app/components/loading-page";
import { mailFeatures } from "@quieter/app/env";
import { consoleSearchSchema } from "@quieter/app/route-search";
import { loadAuthorizedSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import { getGmailCallbackError } from "#/lib/gmail-callback-result.functions";

export const Route = createFileRoute("/_app/console")({
  validateSearch: zodValidator(consoleSearchSchema),
  loaderDeps: ({ search }) => ({ gmail: search.gmail }),
  ssr: "data-only",
  loader: async ({ deps, location }) => {
    if (!mailFeatures.managed) {
      throw redirect({ to: "/", replace: true });
    }
    const user = await loadAuthorizedSessionUser(getSessionUser);
    if (!user || user.needsOnboarding) {
      throw redirect({
        search: { returnTo: location.href },
        to: user ? "/onboarding" : "/auth",
      });
    }
    return {
      gmailError: deps.gmail === "error" ? await getGmailCallbackError() : null,
      user,
    };
  },
  head: () => ({ meta: [{ title: "Console | quieter" }] }),
  pendingMs: 0,
  pendingComponent: LoadingPage,
});

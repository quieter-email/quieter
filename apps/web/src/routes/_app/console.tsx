import { LoadingPage } from "@quieter/app/components/loading-page";
import { consoleSearchSchema } from "@quieter/app/route-search";
import { loadAuthorizedSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";

export const Route = createFileRoute("/_app/console")({
  validateSearch: zodValidator(consoleSearchSchema),
  ssr: "data-only",
  loader: async ({ location }) => {
    const user = await loadAuthorizedSessionUser(getSessionUser);
    if (!user || user.needsOnboarding) {
      throw redirect({
        search: { returnTo: location.href },
        to: user ? "/onboarding" : "/auth",
      });
    }
    return { user };
  },
  head: () => ({ meta: [{ title: "Console | quieter" }] }),
  pendingMs: 0,
  pendingComponent: LoadingPage,
});

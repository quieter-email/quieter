import { LoadingPage } from "@quieter/app/components/loading-page";
import { mailFeatures } from "@quieter/app/env";
import {
  resolveWorkspace,
  mailboxSearchSchema,
} from "@quieter/app/route-search";
import { loadAuthorizedSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import { getGmailCallbackError } from "#/lib/gmail-callback-result.functions";

export const Route = createFileRoute("/_app/")({
  validateSearch: zodValidator(mailboxSearchSchema),
  loaderDeps: ({ search }) => ({ gmail: search.gmail }),
  ssr: "data-only",
  loader: async ({ deps, location }) => {
    const user = await loadAuthorizedSessionUser(getSessionUser);

    if (!user) {
      return redirect({
        search: {
          returnTo: location.href,
        },
        to: "/auth",
      });
    }

    if (user.needsOnboarding) {
      return redirect({
        search: { returnTo: location.href },
        to: "/onboarding",
      });
    }

    if (
      mailFeatures.managed &&
      resolveWorkspace({
        search: location.searchStr,
        preference: user.defaultWorkspace,
      }) === "console"
    ) {
      throw redirect({ to: "/console", replace: true });
    }

    return {
      gmailError: deps.gmail === "error" ? await getGmailCallbackError() : null,
      user,
    };
  },
  pendingMs: 0,
  pendingComponent: LoadingPage,
});

export type MailboxSearch = ReturnType<typeof Route.useSearch>;

import { LoadingPage } from "@quieter/app/components/loading-page";
import { mailFeatures } from "@quieter/app/env";
import {
  resolveWorkspace,
  mailboxSearchSchema,
  workspaceSearchSchema,
} from "@quieter/app/route-search";
import { loadAuthorizedSessionUser } from "@quieter/app/session-user";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

import { getSessionUser } from "#/lib/auth.functions";
import { getGmailCallbackError } from "#/lib/gmail-callback-result.functions";

export const Route = createFileRoute("/_app/")({
  validateSearch: zodValidator(mailboxSearchSchema),
  loaderDeps: ({ search }) => ({
    billing: search.billing,
    checkoutId: search.checkoutId,
    gmail: search.gmail,
  }),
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
        search:
          deps.billing === undefined
            ? { returnTo: location.href }
            : { billing: deps.billing, checkoutId: deps.checkoutId, step: 2 },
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
      throw redirect({
        replace: true,
        search: {
          settings: workspaceSearchSchema.parse(location.search).settings,
        },
        to: "/console",
      });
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

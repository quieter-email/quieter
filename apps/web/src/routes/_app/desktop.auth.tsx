import { LoadingPage } from "@quieter/app/components/loading-page";
import { loadFreshSessionUser } from "@quieter/app/session-user";
import {
  desktopAuthQuerySchema,
  mobileAuthQuerySchema,
} from "@quieter/auth/desktop";
import { createFileRoute } from "@tanstack/react-router";

import { DesktopAuthScreen } from "#/components/desktop-auth-screen";
import { getSessionUser } from "#/lib/auth.functions";

export const Route = createFileRoute("/_app/desktop/auth")({
  validateSearch: (search) => {
    const mobile = search.platform === "mobile";
    const schema = mobile ? mobileAuthQuerySchema : desktopAuthQuerySchema;
    return {
      desktopAuth:
        mobile || search.platform === undefined
          ? (schema.safeParse(search).data ?? null)
          : null,
      deviceCleanup:
        search.deviceCleanup === "unavailable" ? "unavailable" : undefined,
      mobile,
    };
  },
  ssr: "data-only",
  loader: async () => ({ user: await loadFreshSessionUser(getSessionUser) }),
  head: () => ({
    meta: [
      { title: "Sign in to quieter" },
      { content: "noindex, nofollow", name: "robots" },
      { content: "no-referrer", name: "referrer" },
    ],
  }),
  headers: () => ({ "Cache-Control": "no-store" }),
  pendingComponent: LoadingPage,
  component: DesktopAuthScreen,
});

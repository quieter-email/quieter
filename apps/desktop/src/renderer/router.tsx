import { AppProviders } from "@quieter/app/components/app-providers";
import {
  AuthPendingPage,
  LoadingPage,
} from "@quieter/app/components/loading-page";
import { SettingsDialogHost } from "@quieter/app/features/settings/components/settings-dialog-host";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import { stringifySearch } from "@quieter/app/lib/stringify-search";
import {
  consoleSearchSchema,
  resolveWorkspace,
  mailboxSearchSchema,
  onboardingSearchSchema,
  workspaceSearchSchema,
} from "@quieter/app/route-search";
import {
  extractRouteSessionUser,
  loadAuthorizedSessionUser,
  loadFreshSessionUser,
} from "@quieter/app/session-user";
import type { SessionUser } from "@quieter/app/session-user";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  useMatches,
  useNavigate,
} from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";
import { useEffect } from "react";
import { z } from "zod";

import { DesktopAuthScreen } from "./auth-screen";
import { DesktopSetupEvents } from "./desktop-setup";
import { DesktopErrorScreen, DesktopNotFoundScreen } from "./error-screen";

const userSchema = z.object({
  defaultWorkspace: z.enum(["mail", "console"]).nullish(),
  email: z.string(),
  emailVerified: z.boolean(),
  id: z.string(),
  image: z.string().nullable(),
  name: z.string(),
  needsOnboarding: z.boolean(),
  sessionId: z.string().min(1).optional(),
});

const loadUser = async (): Promise<SessionUser | null> => {
  const response = await fetch(
    `${window.quieterDesktop.apiBaseURL}/api/desktop/session`
  );
  if (!response.ok) {
    throw new Error("Unable to reach your account. Please try again.");
  }
  const data: unknown = await response.json();
  const user = userSchema.nullable().parse(data);
  if (user === null) {
    return null;
  }
  if (user.sessionId !== undefined) {
    return { ...user, sessionId: user.sessionId };
  }
  const { data: session } = await authClient.getSession();
  return session?.user.id === user.id
    ? { ...user, sessionId: session.session.id }
    : null;
};

const DesktopAppLayout = () => {
  const initialUser = useMatches({
    select: extractRouteSessionUser,
  });

  return (
    <AppProviders initialUser={initialUser}>
      {initialUser && <DesktopSetupEvents userId={initialUser.id} />}
      <Outlet />
      <SettingsDialogHost user={initialUser} />
    </AppProviders>
  );
};

const DesktopRoot = () => {
  const navigate = useNavigate();
  useEffect(
    () =>
      window.quieterDesktop.reminderNotifications.onOpen((event) => {
        void (async () => {
          try {
            await navigate({
              search: {
                mailbox: "inbox",
                mailboxId: event.mailboxId,
                reminderId: event.reminderId,
              },
              to: "/",
            });
          } catch (error) {
            toastError(error, { boundary: "desktop-reminder-open" });
          }
        })();
      }),
    [navigate]
  );
  return <Outlet />;
};

const rootRoute = createRootRoute({
  component: DesktopRoot,
  errorComponent: DesktopErrorScreen,
  notFoundComponent: DesktopNotFoundScreen,
});

const appRoute = createRoute({
  validateSearch: zodValidator(workspaceSearchSchema),
  component: DesktopAppLayout,
  getParentRoute: () => rootRoute,
  id: "_app",
});

const authRoute = createRoute({
  validateSearch: zodValidator(
    z.object({
      deviceCleanup: z.literal("unavailable").optional(),
      returnTo: z.string().optional(),
    })
  ),
  component: DesktopAuthScreen,
  getParentRoute: () => appRoute,
  loader: async ({ location }) => {
    const user = await loadFreshSessionUser(loadUser);
    if (user) {
      const returnTo = getSafeAuthReturnTo(
        new URLSearchParams(location.searchStr).get("returnTo")
      );
      if (user.needsOnboarding) {
        throw redirect({ search: { returnTo }, to: "/onboarding" });
      }
      throw redirect({ href: returnTo ?? "/" });
    }
  },
  path: "/auth",
});

const inboxRoute = createRoute({
  validateSearch: zodValidator(mailboxSearchSchema),
  component: lazyRouteComponent(
    async () => await import("./inbox-route"),
    "DesktopInboxRoute"
  ),
  getParentRoute: () => appRoute,
  loader: async ({ location }) => {
    const user = await loadAuthorizedSessionUser(loadUser);
    if (!user) {
      throw redirect({ search: { returnTo: location.href }, to: "/auth" });
    }
    if (user.needsOnboarding) {
      throw redirect({
        search: { returnTo: location.href },
        to: "/onboarding",
      });
    }
    if (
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
    return { user };
  },
  path: "/",
  pendingMs: 0,
  pendingComponent: LoadingPage,
});

const consoleRoute = createRoute({
  validateSearch: zodValidator(consoleSearchSchema),
  component: lazyRouteComponent(
    async () =>
      await import("@quieter/app/features/console/components/console-route-component"),
    "ConsoleRouteComponent"
  ),
  getParentRoute: () => appRoute,
  loader: async ({ location }) => {
    const user = await loadAuthorizedSessionUser(loadUser);
    if (!user || user.needsOnboarding) {
      throw redirect({
        search: { returnTo: location.href },
        to: user ? "/onboarding" : "/auth",
      });
    }
    return { gmailError: null, user };
  },
  path: "/console",
  pendingMs: 0,
  pendingComponent: LoadingPage,
});

const onboardingRoute = createRoute({
  validateSearch: zodValidator(onboardingSearchSchema),
  component: lazyRouteComponent(
    async () =>
      await import("@quieter/app/features/onboarding/components/onboarding-screen"),
    "OnboardingScreen"
  ),
  getParentRoute: () => appRoute,
  loader: async ({ location }) => {
    const user = await loadFreshSessionUser(loadUser);
    const returnTo = getSafeAuthReturnTo(
      new URLSearchParams(location.searchStr).get("returnTo")
    );
    if (!user) {
      throw redirect({ search: { returnTo: location.href }, to: "/auth" });
    }
    if (!user.needsOnboarding) {
      throw redirect({ href: returnTo ?? "/" });
    }
    return { gmailError: null, user };
  },
  path: "/onboarding",
  pendingComponent: AuthPendingPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  loader: () => {
    throw redirect({ to: "/auth" });
  },
  path: "/home",
});

const designSystemRoute = createRoute({
  component: lazyRouteComponent(
    async () =>
      await import("@quieter/app/features/design-system/components/design-system-showcase"),
    "DesignSystemShowcase"
  ),
  getParentRoute: () => appRoute,
  path: "/design-system",
});

const legalRoutes = (
  ["/privacy", "/cookies", "/terms", "/imprint"] as const
).map((path) =>
  createRoute({
    getParentRoute: () => rootRoute,
    loader: async () => {
      await window.quieterDesktop.openExternal(path);
      throw redirect({ to: "/" });
    },
    path,
  })
);

export const router = createRouter({
  stringifySearch,
  defaultPendingMinMs: 0,
  routeTree: rootRoute.addChildren([
    appRoute.addChildren([
      authRoute,
      inboxRoute,
      consoleRoute,
      onboardingRoute,
      designSystemRoute,
    ]),
    homeRoute,
    ...legalRoutes,
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

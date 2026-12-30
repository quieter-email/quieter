import { setBrowserRouteReader } from "@quieter/app/lib/browser-error-reporting";

import "./lib/app-runtime";

import { createRouter, defaultStringifySearch } from "@tanstack/react-router";

import { RootErrorComponent } from "./components/root/root-error-component";
import { RootNotFoundComponent } from "./components/root/root-not-found-component";
import { handleDeploymentPreloadError } from "./lib/stale-deployment";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const router = createRouter({
    // Without these, only the root route gets the branded screens and every
    // other route falls back to the router's built-in error markup.
    defaultErrorComponent: RootErrorComponent,
    defaultNotFoundComponent: RootNotFoundComponent,
    defaultPendingMinMs: 0,
    routeTree,
    scrollRestoration: true,
    stringifySearch: (search) =>
      defaultStringifySearch(
        Object.fromEntries(
          Object.entries(search).filter(
            ([, value]) => value !== undefined && value !== null && value !== ""
          )
        )
      ),
  });

  if (!router.isServer) {
    window.addEventListener("vite:preloadError", handleDeploymentPreloadError);
    setBrowserRouteReader(() => router.state.matches.at(-1)?.routeId);
  }

  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

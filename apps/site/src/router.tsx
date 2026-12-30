import { setBrowserRouteReader } from "@quieter/app/lib/browser-error-reporting";
import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const router = createRouter({ routeTree, scrollRestoration: true });
  if (!router.isServer) {
    setBrowserRouteReader(() => router.state.matches.at(-1)?.routeId);
  }
  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

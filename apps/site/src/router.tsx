import { clientEnv } from "@quieter/app/env";
import { shouldDiscardClientError } from "@quieter/app/lib/client-error-reporting";
import * as Sentry from "@sentry/react";
import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const router = createRouter({ routeTree, scrollRestoration: true });
  if (!router.isServer && !import.meta.env.DEV && clientEnv.VITE_SENTRY_DSN) {
    Sentry.init({
      beforeSend: (event, hint) =>
        shouldDiscardClientError(event, hint.originalException) ? null : event,
      dsn: clientEnv.VITE_SENTRY_DSN,
      environment: import.meta.env.MODE,
      tracesSampleRate: 0.05,
    });
  }
  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

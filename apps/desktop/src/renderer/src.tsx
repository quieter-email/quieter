import { clientEnv } from "@quieter/app/env";
import { authClient, configureAppAuthClient } from "@quieter/app/lib/auth";
import { shouldDiscardClientError } from "@quieter/app/lib/client-error-reporting";
import { toastError } from "@quieter/app/lib/error-toast";
import { configureAppRuntime } from "@quieter/app/runtime";
import { prepareReportedEvent } from "@quieter/observability";
import { ColorModeProvider } from "@quieter/ui/color-mode";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Toaster } from "@quieter/ui/toaster";
import * as Sentry from "@sentry/react";
import { RouterProvider } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";

import { DESKTOP_TITLE_BAR_HEIGHT } from "../shared/bridge";
import { openDesktopSetup } from "./desktop-setup";
import { DesktopShell } from "./desktop-shell";
import { router } from "./router";
import { registerSignOutCleanup } from "./sign-out-cleanup";

import "./styles.css";

Sentry.init({
  beforeSend: (event, hint) =>
    shouldDiscardClientError(event, hint.originalException)
      ? null
      : prepareReportedEvent(event, hint.originalException),
  dsn: clientEnv.VITE_SENTRY_DSN,
  enabled:
    clientEnv.VITE_SENTRY_DSN !== undefined &&
    (!import.meta.env.DEV || clientEnv.VITE_QUIETER_LOCAL_TELEMETRY === "true"),
  environment: import.meta.env.DEV ? "development" : "production",
});

configureAppRuntime({
  apiBaseURL: window.quieterDesktop.apiBaseURL,
  openDesktopSetup,
  openExternal: window.quieterDesktop.openExternal,
  platform: "desktop",
  reminderNotifications: window.quieterDesktop.reminderNotifications,
  signOutDesktopSession: window.quieterDesktop.signOut,
});
configureAppAuthClient({ baseURL: window.quieterDesktop.apiBaseURL });
document.documentElement.dataset.platform = window.quieterDesktop.platform;
document.documentElement.style.setProperty(
  "--desktop-title-bar-height",
  `${DESKTOP_TITLE_BAR_HEIGHT}px`
);

const SessionEvents = () => {
  const { data, refetch } = authClient.useSession();
  const userId = data?.user.id ?? null;
  useEffect(() => {
    void (async () => {
      try {
        await window.quieterDesktop.setReminderNotificationUser(userId);
      } catch (error) {
        toastError(error, { boundary: "desktop-reminder-session" });
      }
    })();
    return () => {
      void (async () => {
        try {
          await window.quieterDesktop.setReminderNotificationUser(null);
        } catch {
          // The renderer may disappear during session cleanup.
        }
      })();
    };
  }, [userId]);
  useEffect(() => {
    const refreshSession = async () => {
      try {
        await refetch({ query: { disableCookieCache: true } });
        await window.quieterDesktop.setReminderNotificationUser(userId);
        await router.invalidate();
      } catch (error) {
        toastError(error);
      }
    };
    const refresh = () => {
      void refreshSession();
    };
    const stopAuthenticated = window.onAuthenticated(refresh);
    const stopCleanup = registerSignOutCleanup();
    const stopUserUpdated = window.onUserUpdated(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      stopAuthenticated();
      stopUserUpdated();
      stopCleanup();
      window.removeEventListener("focus", refresh);
    };
  }, [refetch, userId]);
  return null;
};

const root = document.querySelector("#root");
if (!root) {
  throw new Error("The application root is missing.");
}

createRoot(root).render(
  <ColorModeProvider initialColorMode="system">
    <FocusIndicators />
    <MotionConfig reducedMotion="user">
      <SessionEvents />
      <DesktopShell>
        <RouterProvider router={router} />
      </DesktopShell>
      <Toaster />
    </MotionConfig>
  </ColorModeProvider>
);

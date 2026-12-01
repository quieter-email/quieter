"use client";

import { apiKeyClient } from "@better-auth/api-key/client";
import { electronProxyClient } from "@better-auth/electron/proxy";
import { passkeyClient } from "@better-auth/passkey/client";
import {
  DESKTOP_AUTH_CALLBACK_PATH,
  DESKTOP_AUTH_CLIENT_ID,
  DESKTOP_AUTH_PROTOCOL_SCHEME,
} from "@quieter/auth/desktop";
import * as Sentry from "@sentry/react";
import {
  lastLoginMethodClient,
  magicLinkClient,
  organizationClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { z } from "zod";

import { appFetch, appRuntime } from "../runtime";
import { draftRecoveryJournal } from "./draft-recovery-journal";
import { captureQueryPersistenceCleanup } from "./query-persister";

const createAppAuthClient = (options: { baseURL?: string } = {}) => {
  const currentURL =
    options.baseURL ??
    (typeof window === "undefined" ? undefined : window.location.href);
  const customOrigin =
    currentURL && !/^https?:/u.test(currentURL) ? new URL(currentURL) : null;

  return createAuthClient({
    baseURL:
      customOrigin === null
        ? options.baseURL
        : "https://quieter-desktop.invalid/api/auth",
    fetchOptions: {
      customFetchImpl:
        customOrigin === null
          ? appFetch
          : async (input, init) => {
              const url = new URL(
                input instanceof Request ? input.url : input.toString()
              );
              const destination = new URL(
                `${url.pathname}${url.search}`,
                customOrigin
              );
              return await appFetch(
                input instanceof Request
                  ? new Request(destination, input)
                  : destination,
                init
              );
            },
    },
    plugins: [
      passkeyClient(),
      organizationClient(),
      apiKeyClient(),
      lastLoginMethodClient(),
      magicLinkClient(),
      electronProxyClient({
        callbackPath: DESKTOP_AUTH_CALLBACK_PATH,
        clientID: DESKTOP_AUTH_CLIENT_ID,
        protocol: { scheme: DESKTOP_AUTH_PROTOCOL_SCHEME },
      }),
    ],
  });
};

// oxlint-disable-next-line import/no-mutable-exports -- Each app configures the client transport before rendering shared account UI.
export let authClient = createAppAuthClient();

export const configureAppAuthClient = (options: { baseURL: string }) => {
  authClient = createAppAuthClient(options);
};

export const deviceCleanupNotice =
  "Some data could not be removed from this device. Clear site data in your browser settings if this is a shared device.";

export const captureBrowserSessionCleanup = (sessionId: string) => {
  const clearQueries = captureQueryPersistenceCleanup(sessionId);
  const clearRecovery = draftRecoveryJournal.captureCleanup(sessionId);
  return {
    finish: async (): Promise<"complete" | "unavailable"> => {
      const deadline = Promise.withResolvers<null>();
      const timer = setTimeout(() => {
        deadline.resolve(null);
      }, 3000);
      const results = await Promise.race([
        Promise.allSettled([clearQueries?.(), clearRecovery?.()]),
        deadline.promise,
      ]);
      clearTimeout(timer);
      if (results === null) {
        return "unavailable";
      }
      const failures = results
        .filter((result) => result.status === "rejected")
        .map((result): unknown => result.reason);
      if (failures.length > 0) {
        Sentry.captureException(
          new AggregateError(failures, "Device session cleanup failed."),
          { tags: { boundary: "device-session-cleanup" } }
        );
      }
      return clearQueries?.hasDurableCleanup === true &&
        clearRecovery !== undefined &&
        failures.length === 0
        ? "complete"
        : "unavailable";
    },
    isDurableAuthorityCurrent: async () =>
      clearRecovery !== undefined &&
      clearQueries !== undefined &&
      (await clearQueries.isCurrent()),
  };
};

export const signOutWebSession = async (sessionId: string) => {
  const cleanup = captureBrowserSessionCleanup(sessionId);
  const response = await appFetch("/api/auth/retire-session", {
    body: JSON.stringify({ sessionId }),
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const body = z
    .object({ message: z.string().optional(), success: z.boolean().optional() })
    .safeParse(payload);
  if (!response.ok || body.data?.success !== true) {
    const message = body.data?.message ?? "Could not sign out.";
    throw new Error(message, { cause: { message, status: response.status } });
  }
  return await cleanup.finish();
};

export const signOutSession = async (sessionId: string) => {
  if (appRuntime.platform === "desktop") {
    if (appRuntime.signOutDesktopSession === undefined) {
      throw new Error("Could not sign out. Please try again.");
    }
    await appRuntime.signOutDesktopSession(sessionId);
    return "complete" as const;
  }
  return await signOutWebSession(sessionId);
};

export const signOut = async () => {
  const clearQueries = captureQueryPersistenceCleanup();
  const clearRecovery = draftRecoveryJournal.captureCleanup();
  if (!(clearQueries && clearRecovery) || !(await clearQueries.isCurrent())) {
    throw new Error("Your session is still loading. Please try again.");
  }
  const response = await authClient.signOut();
  if (response.error) {
    throw new Error(response.error.message ?? "Could not sign out.", {
      cause: response.error,
    });
  }
  const results = await Promise.allSettled([clearRecovery(), clearQueries()]);
  const failures = results
    .filter((result) => result.status === "rejected")
    .map((result): unknown => result.reason);
  if (failures.length > 0) {
    throw new AggregateError(failures, "Local sign-out cleanup failed.");
  }
  return response;
};

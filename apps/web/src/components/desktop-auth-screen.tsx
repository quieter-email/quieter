"use client";

import { AuthLayout } from "@quieter/app/components/auth-layout";
import { appName } from "@quieter/app/env";
import {
  authClient,
  deviceCleanupNotice,
  signOutWebSession,
} from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  DESKTOP_AUTH_BROWSER_PATH,
  DESKTOP_AUTH_CALLBACK_PATH,
  DESKTOP_AUTH_CODE_LIFETIME_SECONDS,
  DESKTOP_AUTH_PROTOCOL_SCHEME,
} from "@quieter/auth/desktop";
import { Button } from "@quieter/ui/button";
import { FieldLabel } from "@quieter/ui/field";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { useMutation } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { AuthCredentials } from "#/components/auth-screen";

const routeApi = getRouteApi("/_app/desktop/auth");
const desktopCallback = `${DESKTOP_AUTH_PROTOCOL_SCHEME}:/${DESKTOP_AUTH_CALLBACK_PATH}`;
const restartInstruction = `In ${appName} desktop, choose Start a new sign-in, then use the new browser tab.`;

type Handoff =
  | { kind: "approval" }
  | { code: string; expiresAt: number; kind: "issued" }
  | { kind: "expired" };

export const DesktopAuthScreen = () => {
  const { desktopAuth, deviceCleanup } = routeApi.useSearch();
  const { user } = routeApi.useLoaderData();
  const [handoff, setHandoff] = useState<Handoff>({ kind: "approval" });
  const [copied, setCopied] = useState(false);
  const returnTo =
    desktopAuth === null
      ? DESKTOP_AUTH_BROWSER_PATH
      : `${DESKTOP_AUTH_BROWSER_PATH}?${new URLSearchParams(desktopAuth)}`;

  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Transferring a browser session only updates the local handoff code.
  const transferMutation = useMutation({
    mutationFn: async () => {
      if (desktopAuth === null || user === null) {
        throw new Error("Open sign-in from the desktop app to continue.");
      }
      const expiresAt = Date.now() + DESKTOP_AUTH_CODE_LIFETIME_SECONDS * 1000;
      const response = await authClient.electron.transferUser({
        fetchOptions: {
          headers: { "x-quieter-expected-session": user.sessionId },
          query: desktopAuth,
        },
      });
      if (response.error) {
        throw new Error(
          response.error.message ??
            "The sign-in handoff could not be completed.",
          { cause: response.error }
        );
      }
      const identifier = response.data?.electron_authorization_code;
      if (identifier === undefined || !/^[A-Za-z0-9]{32}$/u.test(identifier)) {
        throw new Error("The sign-in handoff could not be completed.");
      }
      // Match the native exchange's token format and bind it to this tab's request.
      const code = btoa(
        JSON.stringify({ identifier, state: desktopAuth.state })
      )
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/[=]+$/u, "");
      if (Date.now() >= expiresAt) {
        setHandoff({ kind: "expired" });
        return;
      }
      setHandoff({ code, expiresAt, kind: "issued" });
      window.location.assign(`${desktopCallback}#token=${code}`);
    },
    mutationKey: ["auth", "desktop", "transfer"],
    onError: (error) => {
      toastError(error, { boundary: "desktop-auth-transfer" });
    },
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Sign-out clears only the captured session's queries.
  const switchAccount = useMutation({
    mutationFn: signOutWebSession,
    onError: (error) => {
      toastError(error, { boundary: "desktop-auth-switch-account" });
    },
    onSuccess: (cleanup) => {
      const target = new URL(returnTo, window.location.origin);
      if (cleanup === "unavailable") {
        target.searchParams.set("deviceCleanup", cleanup);
      }
      window.location.assign(target.href);
    },
  });

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    if (handoff.kind === "issued") {
      const expire = () => {
        if (Date.now() >= handoff.expiresAt) {
          setHandoff({ kind: "expired" });
        }
      };
      const timeout = window.setTimeout(
        expire,
        Math.max(0, handoff.expiresAt - Date.now())
      );
      document.addEventListener("visibilitychange", expire);
      cleanup = () => {
        window.clearTimeout(timeout);
        document.removeEventListener("visibilitychange", expire);
      };
    }
    return cleanup;
  }, [handoff]);

  const openQuieter = () => {
    if (handoff.kind !== "issued") {
      return;
    }
    if (Date.now() >= handoff.expiresAt) {
      setHandoff({ kind: "expired" });
      return;
    }
    window.location.assign(`${desktopCallback}#token=${handoff.code}`);
  };

  const copyAuthorizationCode = async () => {
    if (handoff.kind !== "issued") {
      return;
    }
    if (Date.now() >= handoff.expiresAt) {
      setHandoff({ kind: "expired" });
      return;
    }
    try {
      await navigator.clipboard.writeText(handoff.code);
      setCopied(true);
    } catch (error) {
      toastError(error, { boundary: "desktop-auth-copy" });
    }
  };

  return (
    <AuthLayout title={`Continue to ${appName}`}>
      {deviceCleanup === "unavailable" ? (
        <output className="mt-4 block text-body-sm text-muted-fg">
          {deviceCleanupNotice}
        </output>
      ) : null}
      {desktopAuth === null && (
        <Text className="mt-6" tone="muted">
          Open the {appName} desktop app and choose Continue in browser to sign
          in.
        </Text>
      )}
      {desktopAuth !== null && handoff.kind === "expired" && (
        <output className="mt-8 block text-body-sm text-muted-fg">
          This sign-in code has expired. {restartInstruction}
        </output>
      )}
      {desktopAuth !== null && handoff.kind === "issued" && (
        <div className="mt-8 grid gap-3">
          <Button fullWidth onClick={openQuieter} type="button">
            Open {appName}
          </Button>
          <TextField>
            <FieldLabel htmlFor="desktop-sign-in-code">
              App did not open? Paste this code in {appName}.
            </FieldLabel>
            <TextFieldInput
              aria-describedby="desktop-sign-in-code-help"
              autoComplete="off"
              id="desktop-sign-in-code"
              readOnly
              value={handoff.code}
            />
          </TextField>
          <Button
            onClick={() => {
              void copyAuthorizationCode();
            }}
            fullWidth
            type="button"
            variant="secondary"
          >
            {copied ? "Copied" : "Copy sign-in code"}
          </Button>
          <Text id="desktop-sign-in-code-help" size="sm" tone="muted">
            This code works once and expires after{" "}
            {DESKTOP_AUTH_CODE_LIFETIME_SECONDS / 60} minutes. If {appName}
            rejects it, start a new sign-in from the desktop app.
          </Text>
        </div>
      )}
      {desktopAuth !== null && handoff.kind === "approval" && user !== null && (
        <div className="mt-8 grid gap-3">
          <Button
            disabled={switchAccount.isPending}
            fullWidth
            onClick={() => {
              transferMutation.mutate();
            }}
            pending={transferMutation.isPending}
            pendingLabel={`Opening ${appName}`}
            type="button"
          >
            Continue as {user.name || user.email}
          </Button>
          <Button
            disabled={transferMutation.isPending}
            fullWidth
            onClick={() => {
              switchAccount.mutate(user.sessionId);
            }}
            pending={switchAccount.isPending}
            pendingLabel="Switching account"
            type="button"
            variant="secondary"
          >
            Use another account
          </Button>
          <Text size="caption" tone="muted">
            Signed in as {user.email}.
          </Text>
        </div>
      )}
      {desktopAuth !== null && handoff.kind === "approval" && user === null && (
        <AuthCredentials returnTo={returnTo} />
      )}
    </AuthLayout>
  );
};

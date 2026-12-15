import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { clearAttachments } from "./attachment-cache";
import { createMobileDataClient } from "./data";
import type { MobileSessionUser } from "./session-transport";
import {
  getMobileSessionUser,
  mobileAPIOrigin,
  openMobileSignIn,
  parseStoredSession,
  retireMobileSession,
} from "./session-transport";

export { mobileAPIOrigin } from "./session-transport";

type ActiveSession = {
  client: ReturnType<typeof createMobileDataClient>;
  cookie: string;
  user: MobileSessionUser;
};

type SessionState =
  | { kind: "initial" | "restoring" | "signing-in" | "clearing" }
  | { kind: "signed-out"; error?: string }
  | { kind: "restore-failed"; error: string }
  | { kind: "signing-out"; session: ActiveSession }
  | { kind: "signed-in"; session: ActiveSession; error?: string };

const storageKey = "quieter.auth.session";
const storageOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const listeners = new Set<() => void>();
let state: SessionState = { kind: "initial" };
let validatingSession: string | null = null;

const getSnapshot = () => state;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const publish = (next: SessionState) => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

const forgetSession = async (session: ActiveSession, error?: string) => {
  publish({ kind: "clearing" });
  session.client.queryClient.clear();
  clearAttachments("all");
  try {
    await SecureStore.deleteItemAsync(storageKey);
    publish({ error, kind: "signed-out" });
  } catch {
    publish({
      error: "Could not remove the saved sign-in from this device.",
      kind: "signed-out",
    });
  }
};

const revalidateSession = async () => {
  if (state.kind !== "signed-in") {
    return;
  }
  const {
    cookie,
    user: { sessionId },
  } = state.session;
  if (validatingSession === sessionId) {
    return;
  }
  validatingSession = sessionId;
  try {
    const user = await getMobileSessionUser(cookie);
    const current = getSnapshot();
    if (
      current.kind !== "signed-in" ||
      current.session.user.sessionId !== sessionId
    ) {
      return;
    }
    if (user?.sessionId !== sessionId) {
      await forgetSession(
        current.session,
        "Your session expired. Sign in again."
      );
      return;
    }
    publish({ ...current, session: { ...current.session, user } });
  } catch {
    // A temporary connection failure does not invalidate a verified session.
  } finally {
    if (validatingSession === sessionId) {
      validatingSession = null;
    }
  }
};

const activateSession = (cookie: string, user: MobileSessionUser) => {
  const { sessionId } = user;
  const client = createMobileDataClient({
    apiOrigin: mobileAPIOrigin,
    headers: (): Record<string, string> =>
      state.kind === "signed-in" && state.session.user.sessionId === sessionId
        ? { cookie }
        : {},
    onUnauthorized: () => {
      if (
        state.kind === "signed-in" &&
        state.session.user.sessionId === sessionId
      ) {
        // A connected account can expire independently of the Quieter session.
        void revalidateSession();
      }
    },
  });
  publish({ kind: "signed-in", session: { client, cookie, user } });
};

const restoreSession = async () => {
  if (state.kind !== "initial" && state.kind !== "restore-failed") {
    return;
  }
  publish({ kind: "restoring" });
  try {
    const stored = await SecureStore.getItemAsync(storageKey, storageOptions);
    const cookie = stored === null ? null : parseStoredSession(stored);
    const user = cookie === null ? null : await getMobileSessionUser(cookie);
    if (cookie !== null && user !== null) {
      activateSession(cookie, user);
      return;
    }
    clearAttachments("all");
    if (stored !== null) {
      await SecureStore.deleteItemAsync(storageKey);
    }
    publish({ kind: "signed-out" });
  } catch {
    publish({
      error: "Could not restore your sign-in. Please try again.",
      kind: "restore-failed",
    });
  }
};

const signIn = async () => {
  const previous = getSnapshot();
  if (previous.kind !== "signed-out" && previous.kind !== "restore-failed") {
    return;
  }
  publish({ kind: "signing-in" });
  let issuedSession: { cookie: string; user: MobileSessionUser } | null = null;
  try {
    const cookie = await openMobileSignIn();
    if (cookie === null) {
      publish(previous);
      return;
    }
    const user = await getMobileSessionUser(cookie);
    if (user === null) {
      throw new Error("The new session could not be verified.");
    }
    issuedSession = { cookie, user };
    await SecureStore.setItemAsync(
      storageKey,
      `${mobileAPIOrigin.origin}\n${cookie}`,
      storageOptions
    );
    activateSession(cookie, user);
  } catch {
    if (issuedSession !== null) {
      await retireMobileSession(issuedSession).catch(() => null);
    }
    publish({
      error: "Could not sign in. Please try again.",
      kind: previous.kind,
    });
  }
};

const signOut = async () => {
  if (state.kind !== "signed-in") {
    return;
  }
  const { session } = state;
  publish({ kind: "signing-out", session });
  try {
    await retireMobileSession(session);
  } catch {
    publish({
      error: "Could not sign out. Please try again.",
      kind: "signed-in",
      session,
    });
    return;
  }
  await forgetSession(session);
};

export const useMobileSession = () => {
  const sessionState = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    void restoreSession();
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") {
        void revalidateSession();
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  const session = "session" in sessionState ? sessionState.session : null;
  return {
    client: session?.client ?? null,
    error: "error" in sessionState ? (sessionState.error ?? null) : null,
    restoreFailed: sessionState.kind === "restore-failed",
    restoring:
      sessionState.kind === "initial" ||
      sessionState.kind === "restoring" ||
      sessionState.kind === "clearing",
    retryRestore: restoreSession,
    signIn,
    signOut,
    signingIn: sessionState.kind === "signing-in",
    signingOut: sessionState.kind === "signing-out",
    user: session?.user ?? null,
  };
};

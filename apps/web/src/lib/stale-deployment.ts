import { isDeploymentAssetError } from "@quieter/app/lib/deployment-errors";
import {
  DEPLOYMENT_BUILD_HEADER,
  DEPLOYMENT_RELOAD_HEADER,
  DEPLOYMENT_STATUS_PATH,
  deploymentStatusSchema,
  WEB_API_VERSION,
  WEB_API_VERSION_HEADER,
} from "@quieter/env/deployment";
import { useSyncExternalStore } from "react";

type DeploymentReachability = "current" | "compatible" | "retired" | "unknown";

let reloadRequired = false;
let serverFunctionRejected = false;
let check: Promise<DeploymentReachability> | undefined;
let wakeCheck: Promise<DeploymentReachability> | undefined;
let pollTimer: number | undefined;
const listeners = new Set<() => void>();

const setReloadRequired = (next: boolean) => {
  if (reloadRequired === next) {
    return;
  }
  reloadRequired = next;
  for (const listener of listeners) {
    listener();
  }
};

const readDeployment = async (): Promise<DeploymentReachability> => {
  try {
    const response = await fetch(DEPLOYMENT_STATUS_PATH, {
      cache: "no-store",
      headers: {
        [DEPLOYMENT_BUILD_HEADER]: __QUIETER_BUILD_ID__,
        [WEB_API_VERSION_HEADER]: WEB_API_VERSION,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (
      response.status === 409 &&
      response.headers.get(DEPLOYMENT_RELOAD_HEADER) === "1"
    ) {
      return "retired";
    }
    if (
      !response.ok ||
      response.headers.get("content-type")?.includes("application/json") !==
        true
    ) {
      return "unknown";
    }
    const result = deploymentStatusSchema.safeParse(await response.json());
    if (!result.success) {
      return "unknown";
    }
    const { current } = result.data;
    if (current.buildId === __QUIETER_BUILD_ID__) {
      return "current";
    }
    return current.apiVersion === WEB_API_VERSION ? "compatible" : "retired";
  } catch {
    return "unknown";
  }
};

export const checkForDeploymentUpdate =
  async (): Promise<DeploymentReachability> => {
    if (check) {
      return await check;
    }
    const pending = readDeployment();
    check = pending;
    const result = await pending;
    if (check !== pending) {
      return "unknown";
    }
    check = undefined;
    if (result === "current") {
      serverFunctionRejected = false;
    }
    if (result !== "unknown") {
      setReloadRequired(serverFunctionRejected || result === "retired");
    }
    return result;
  };

const retiredError = () =>
  Object.assign(new Error("Reload the site to continue."), {
    code: "DEPLOYMENT_RETIRED",
    status: 409,
  });

export const deploymentFetch: typeof fetch = async (input, init) => {
  const url = new URL(
    input instanceof Request ? input.url : input,
    window.location.origin
  );
  if (
    url.origin !== window.location.origin ||
    !(
      url.pathname.startsWith("/api/") || url.pathname.startsWith("/_serverFn/")
    )
  ) {
    return await fetch(input, init);
  }
  const method =
    init?.method ?? (input instanceof Request ? input.method : "GET");
  if (url.pathname === "/api/auth/retire-session" && method === "POST") {
    return await fetch(input, init);
  }
  if (wakeCheck) {
    await wakeCheck;
  }
  if (reloadRequired) {
    throw retiredError();
  }
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );
  headers.set(DEPLOYMENT_BUILD_HEADER, __QUIETER_BUILD_ID__);
  headers.set(WEB_API_VERSION_HEADER, WEB_API_VERSION);
  const response = await fetch(input, { ...init, headers });
  if (
    response.status === 409 &&
    response.headers.get(DEPLOYMENT_RELOAD_HEADER) === "1"
  ) {
    check = undefined;
    // Server functions are pinned to a build even when the API stays compatible.
    serverFunctionRejected ||= url.pathname.startsWith("/_serverFn/");
    setReloadRequired(true);
    await response.body?.cancel();
    throw retiredError();
  }
  return response;
};

export const handleDeploymentPreloadError = (event: Event) => {
  if (!("payload" in event && isDeploymentAssetError(event.payload))) {
    return;
  }
  void checkForDeploymentUpdate();
};

const checkVisibleTab = () => {
  if (document.visibilityState === "visible") {
    void checkForDeploymentUpdate();
  }
};

const resume = () => {
  if (document.visibilityState === "visible" && !wakeCheck) {
    wakeCheck = (async () => {
      try {
        return await checkForDeploymentUpdate();
      } finally {
        wakeCheck = undefined;
      }
    })();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    pollTimer = window.setInterval(checkVisibleTab, 60_000);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume, true);
    window.addEventListener("visibilitychange", resume, true);
    checkVisibleTab();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.clearInterval(pollTimer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume, true);
      window.removeEventListener("visibilitychange", resume, true);
    }
  };
};

export const useDeploymentReloadRequired = () =>
  useSyncExternalStore(
    subscribe,
    () => reloadRequired,
    () => false
  );

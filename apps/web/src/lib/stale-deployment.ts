import { isDeploymentAssetError } from "@quieter/app/lib/deployment-errors";
import {
  DEPLOYMENT_BUILD_HEADER,
  DEPLOYMENT_RELOAD_HEADER,
  DEPLOYMENT_STATUS_PATH,
  deploymentStatusSchema,
} from "@quieter/env/deployment";
import { useSyncExternalStore } from "react";

type DeploymentUpdateStatus = "current" | "available" | "required";
type DeploymentReachability = "current" | "retained" | "retired" | "unknown";

let status: DeploymentUpdateStatus = "current";
let retirement: { currentBuild: string; deadline: number } | undefined;
let check: Promise<DeploymentReachability> | undefined;
let checkGeneration = 0;
let pollTimer: number | undefined;
const listeners = new Set<() => void>();

const setStatus = (next: DeploymentUpdateStatus) => {
  if (status === next) {
    return;
  }
  status = next;
  for (const listener of listeners) {
    listener();
  }
};

export const checkForDeploymentUpdate =
  async (): Promise<DeploymentReachability> => {
    if (retirement !== undefined && performance.now() >= retirement.deadline) {
      retirement = undefined;
      setStatus("required");
    }
    if (check !== undefined) {
      return await check;
    }
    const generation = checkGeneration;
    check = (async (): Promise<DeploymentReachability> => {
      try {
        const response = await fetch(DEPLOYMENT_STATUS_PATH, {
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (
          !response.ok ||
          response.headers.get("content-type")?.includes("application/json") !==
            true
        ) {
          return "unknown";
        }
        const result = deploymentStatusSchema.safeParse(await response.json());
        if (!result.success || checkGeneration !== generation) {
          return "unknown";
        }
        const deployment = result.data;
        const currentBuild = deployment.current.buildId;
        if (currentBuild === __QUIETER_BUILD_ID__) {
          retirement = undefined;
          setStatus("current");
          return "current";
        }
        if (
          deployment.previous?.buildId === __QUIETER_BUILD_ID__ &&
          deployment.previous.expiresAt > deployment.serverTime
        ) {
          // Use the server clock so the local clock cannot shorten the grace period.
          const deadline =
            performance.now() +
            deployment.previous.expiresAt -
            deployment.serverTime;
          retirement = {
            currentBuild,
            deadline:
              retirement?.currentBuild === currentBuild
                ? Math.min(retirement.deadline, deadline)
                : deadline,
          };
          setStatus("available");
          return "retained";
        }
        if (deployment.unverifiedPreviousBuildId === __QUIETER_BUILD_ID__) {
          return "unknown";
        }
        retirement = undefined;
        setStatus("required");
        return "retired";
      } catch {
        return "unknown";
      } finally {
        if (checkGeneration === generation) {
          check = undefined;
        }
      }
    })();
    return await check;
  };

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
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );
  headers.set(DEPLOYMENT_BUILD_HEADER, __QUIETER_BUILD_ID__);
  const response = await fetch(input, { ...init, headers });
  if (
    response.status === 409 &&
    response.headers.get(DEPLOYMENT_RELOAD_HEADER) === "1"
  ) {
    checkGeneration += 1;
    check = undefined;
    retirement = undefined;
    setStatus("required");
    await response.body?.cancel();
    throw Object.assign(new Error("Reload the site to continue."), {
      code: "DEPLOYMENT_RETIRED",
      status: 409,
    });
  }
  return response;
};

export const handleDeploymentPreloadError = (event: Event) => {
  if (!("payload" in event && isDeploymentAssetError(event.payload))) {
    return;
  }
  // Preserve the original rejection so lazy loaders reach their route boundary.
  void checkForDeploymentUpdate();
};

const checkForVisibleDeploymentUpdate = () => {
  if (document.visibilityState === "visible") {
    void checkForDeploymentUpdate();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    pollTimer = window.setInterval(checkForVisibleDeploymentUpdate, 60_000);
    window.addEventListener("focus", checkForVisibleDeploymentUpdate);
    window.addEventListener("online", checkForVisibleDeploymentUpdate);
    document.addEventListener(
      "visibilitychange",
      checkForVisibleDeploymentUpdate
    );
    checkForVisibleDeploymentUpdate();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.clearInterval(pollTimer);
      pollTimer = undefined;
      window.removeEventListener("focus", checkForVisibleDeploymentUpdate);
      window.removeEventListener("online", checkForVisibleDeploymentUpdate);
      document.removeEventListener(
        "visibilitychange",
        checkForVisibleDeploymentUpdate
      );
    }
  };
};

export const useDeploymentUpdateStatus = () =>
  useSyncExternalStore<DeploymentUpdateStatus>(
    subscribe,
    () => status,
    () => "current"
  );

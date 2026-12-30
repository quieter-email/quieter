import {
  createWebDeploymentEnv,
  DEPLOYMENT_ASSET_PREFIX,
  DEPLOYMENT_BOOTSTRAP_HEADER,
  DEPLOYMENT_BUILD_HEADER,
  DEPLOYMENT_PROBE_HEADER,
  DEPLOYMENT_RELOAD_HEADER,
  DEPLOYMENT_STATUS_PATH,
  DEPLOYMENT_STATUS_REASON_HEADER,
  DEPLOYMENT_VERSION_HEADER,
  deploymentStatusSchema,
  webReleaseProbeSchema,
  WEB_API_VERSION_HEADER,
} from "@quieter/env/deployment";
import type { DeploymentManifest } from "@quieter/env/deployment";
import { fetchPublicSite } from "@quieter/env/public";
import { fetchPublicApi } from "@quieter/mail/public-api-routing";
import type { PublicApiBindings } from "@quieter/mail/public-api-routing";
import * as Sentry from "@sentry/cloudflare";

import { timingSafeEqual } from "./crypto-utils";
import { releaseArchiveKey } from "./web-release-archive";
import { fetchWebReleaseAsset } from "./web-release-assets";
import { sentryOptions } from "./worker-runtime";

type WebRouterEnv = PublicApiBindings & {
  PublicSite?: Fetcher;
  QUIETER_WEB_DEPLOYMENT?: string;
  WebApp?: Fetcher;
  WebAppScriptName?: string;
  WebReleaseAssets?: R2Bucket;
  WebReleaseA?: Fetcher;
  WebReleaseB?: Fetcher;
  WebReleaseC?: Fetcher;
  WebReleaseProbeToken?: string;
};

const textEncoder = new TextEncoder();
const noStore = { "cache-control": "no-store" };
const reloadRequired = () =>
  new Response("Reload the site to continue.", {
    headers: { ...noStore, [DEPLOYMENT_RELOAD_HEADER]: "1" },
    status: 409,
  });
const manifestCache = new WeakMap<
  Fetcher,
  { expiresAt: number; manifest: DeploymentManifest }
>();

const fetchNativeVersion = async (
  request: Request,
  env: WebRouterEnv,
  versionId: string,
  headers: Headers
) => {
  if (
    env.WebApp === undefined ||
    env.WebAppScriptName === undefined ||
    !/^[\w-]+$/u.test(env.WebAppScriptName)
  ) {
    Sentry.captureException(
      new Error("Native web release binding unavailable")
    );
    return new Response(null, { headers: noStore, status: 503 });
  }
  headers.set(
    "Cloudflare-Workers-Version-Overrides",
    `${env.WebAppScriptName}="${versionId}"`
  );
  headers.set(DEPLOYMENT_VERSION_HEADER, versionId);
  return await env.WebApp.fetch(request.url, new Request(request, { headers }));
};

const readManifest = async (
  url: URL,
  env: WebRouterEnv
): Promise<DeploymentManifest> => {
  if (env.WebApp !== undefined) {
    const cached = manifestCache.get(env.WebApp);
    if (
      url.pathname !== DEPLOYMENT_STATUS_PATH &&
      cached &&
      cached.expiresAt > Date.now()
    ) {
      return cached.manifest;
    }
    const response = await env.WebApp.fetch(
      new URL(DEPLOYMENT_STATUS_PATH, url).href,
      { redirect: "manual", signal: AbortSignal.timeout(3000) }
    );
    if (response.ok) {
      const manifest = deploymentStatusSchema.parse(await response.json());
      if (manifest.current.versionId === undefined) {
        throw new Error("The app did not identify its active Worker version.");
      }
      manifestCache.set(env.WebApp, { expiresAt: Date.now() + 1000, manifest });
      return manifest;
    }
    manifestCache.delete(env.WebApp);
    if (
      response.status !== 404 ||
      response.headers.get(DEPLOYMENT_BOOTSTRAP_HEADER) !== "1"
    ) {
      throw new Error("Cannot read the active web release.");
    }
  }
  return createWebDeploymentEnv(env);
};

const forwardRelease = async (
  request: Request,
  env: WebRouterEnv,
  release: DeploymentManifest["current"]
) => {
  const headers = new Headers(request.headers);
  // Snapshot keys because deleting a live iterator's current key can skip its successor.
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const name of [...headers.keys()]) {
    if (
      name.startsWith("cloudflare-workers-version-") ||
      name.startsWith("cf-workers-version-")
    ) {
      headers.delete(name);
    }
  }
  headers.set(DEPLOYMENT_BUILD_HEADER, release.buildId);
  if (release.versionId !== undefined) {
    return await fetchNativeVersion(request, env, release.versionId, headers);
  }
  const legacy = { a: env.WebReleaseA, b: env.WebReleaseB, c: env.WebReleaseC }[
    release.slot
  ];
  if (legacy === undefined) {
    Sentry.captureException(new Error("Web release slot unavailable"));
    return new Response(null, { headers: noStore, status: 503 });
  }
  return await legacy.fetch(request.url, new Request(request, { headers }));
};

const probeRelease = async (request: Request, url: URL, env: WebRouterEnv) => {
  const token = request.headers.get(DEPLOYMENT_PROBE_HEADER);
  const { WebReleaseProbeToken: expectedToken } = env;
  const probe = webReleaseProbeSchema.safeParse({
    buildId: request.headers.get(DEPLOYMENT_BUILD_HEADER),
    versionId: request.headers.get(DEPLOYMENT_VERSION_HEADER),
  });
  if (
    !token ||
    !expectedToken ||
    !probe.success ||
    (request.method !== "GET" && request.method !== "HEAD")
  ) {
    return new Response(null, { headers: noStore, status: 404 });
  }
  const { buildId, versionId } = probe.data;
  const probeAsset =
    url.pathname.startsWith(`${DEPLOYMENT_ASSET_PREFIX}${buildId}/assets/`) &&
    /\.(?:js|css)$/u.test(url.pathname);
  if (
    url.pathname !== "/api/health" &&
    url.pathname !== "/assets/build-id.txt" &&
    url.pathname !== "/about" &&
    url.pathname !== "/site-password" &&
    !probeAsset
  ) {
    return new Response(null, { headers: noStore, status: 404 });
  }
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(token)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(expectedToken)),
  ]);
  if (!timingSafeEqual(actual, expected)) {
    return new Response(null, { headers: noStore, status: 404 });
  }
  const headers = new Headers({ [DEPLOYMENT_BUILD_HEADER]: buildId });
  const accept = request.headers.get("accept");
  if (accept !== null) {
    headers.set("accept", accept);
  }
  let response: Response;
  if (versionId === "legacy") {
    const { current } = createWebDeploymentEnv(env);
    if (current.buildId !== buildId) {
      return new Response(null, { headers: noStore, status: 404 });
    }
    response = await forwardRelease(
      new Request(request, { headers }),
      env,
      current
    );
  } else {
    response = await fetchNativeVersion(request, env, versionId, headers);
  }
  const result = new Response(response.body, response);
  result.headers.set("cache-control", "no-store");
  return result;
};

const deploymentStatus = async (
  request: Request,
  env: WebRouterEnv,
  manifest: DeploymentManifest
) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      headers: { ...noStore, allow: "GET, HEAD" },
      status: 405,
    });
  }
  const clientVersion = request.headers.get(WEB_API_VERSION_HEADER);
  const clientBuild = request.headers.get(DEPLOYMENT_BUILD_HEADER);
  if (clientVersion !== null && clientBuild !== null) {
    if (clientVersion !== manifest.current.apiVersion) {
      return reloadRequired();
    }
    if (
      clientBuild !== manifest.current.buildId &&
      (clientBuild !== manifest.previous?.buildId ||
        manifest.previous.expiresAt <= Date.now()) &&
      (!/^[\w.-]{1,128}$/u.test(clientBuild) ||
        !(await env.WebReleaseAssets?.head(releaseArchiveKey(clientBuild))))
    ) {
      return reloadRequired();
    }
    if (request.method === "HEAD") {
      return new Response(null, { headers: noStore });
    }
    return Response.json(
      { current: manifest.current, previous: null, serverTime: Date.now() },
      { headers: noStore }
    );
  }
  let { previous } = manifest;
  let retainedStatus:
    | "retained-unavailable"
    | "retained-unverified"
    | undefined;
  if (previous !== null && previous.expiresAt > Date.now()) {
    try {
      const response = await forwardRelease(
        new Request(request.url, {
          redirect: "manual",
          signal: AbortSignal.timeout(3000),
        }),
        env,
        previous
      );
      if (
        response.status === 409 &&
        response.headers.get(DEPLOYMENT_RELOAD_HEADER) === "1"
      ) {
        retainedStatus = "retained-unavailable";
      } else if (
        response.ok &&
        response.headers.get("content-type")?.includes("application/json") ===
          true
      ) {
        const status = deploymentStatusSchema.parse(await response.json());
        if (
          status.current.buildId !== previous.buildId ||
          status.current.versionId !== previous.versionId
        ) {
          retainedStatus = "retained-unavailable";
        }
      } else {
        retainedStatus = "retained-unverified";
      }
    } catch {
      Sentry.captureException(new Error("Retained release probe failed"));
      retainedStatus = "retained-unverified";
    }
  }
  const serverTime = Date.now();
  let unverifiedPreviousBuildId: string | undefined;
  if (previous !== null && previous.expiresAt > serverTime) {
    if (retainedStatus === "retained-unverified") {
      unverifiedPreviousBuildId = previous.buildId;
    }
  } else {
    previous = null;
  }
  return new Response(
    request.method === "HEAD"
      ? null
      : JSON.stringify({
          current: manifest.current,
          previous: retainedStatus === undefined ? previous : null,
          serverTime,
          unverifiedPreviousBuildId,
        }),
    {
      headers: {
        ...noStore,
        "content-type": "application/json",
        ...(retainedStatus === undefined
          ? {}
          : { [DEPLOYMENT_STATUS_REASON_HEADER]: retainedStatus }),
      },
    }
  );
};

const router = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (
      request.headers.has(DEPLOYMENT_PROBE_HEADER) ||
      request.headers.has(DEPLOYMENT_VERSION_HEADER)
    ) {
      return await probeRelease(request, url, env);
    }
    const publicSite = await fetchPublicSite(request, env.PublicSite);
    if (publicSite !== null) {
      return publicSite;
    }
    const api = await fetchPublicApi(request, env);
    if (api !== null) {
      return api;
    }
    let manifest: DeploymentManifest;
    try {
      manifest = await readManifest(url, env);
      if (url.pathname === DEPLOYMENT_STATUS_PATH) {
        return await deploymentStatus(request, env, manifest);
      }
    } catch {
      Sentry.captureException(new Error("Active release unavailable"));
      return new Response(null, {
        headers: {
          ...noStore,
          [DEPLOYMENT_STATUS_REASON_HEADER]: "active-unavailable",
        },
        status: 503,
      });
    }
    if (url.pathname === "/assets/build-id.txt") {
      return new Response(
        request.method === "HEAD" ? null : manifest.current.buildId,
        {
          headers: { ...noStore, "content-type": "text/plain; charset=utf-8" },
        }
      );
    }

    // Retain static assets, never a previous build's mailbox policy or credentials.
    if (!url.pathname.startsWith(DEPLOYMENT_ASSET_PREFIX)) {
      if (
        url.pathname.startsWith("/api/") ||
        url.pathname.startsWith("/_serverFn/")
      ) {
        const apiVersion = request.headers.get(WEB_API_VERSION_HEADER);
        if (apiVersion !== null && apiVersion !== manifest.current.apiVersion) {
          return reloadRequired();
        }
        const requestedBuild = request.headers.get(DEPLOYMENT_BUILD_HEADER);
        if (
          url.pathname.startsWith("/_serverFn/") &&
          requestedBuild !== null &&
          requestedBuild !== manifest.current.buildId
        ) {
          return reloadRequired();
        }
      }
      return await forwardRelease(request, env, manifest.current);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return reloadRequired();
    }
    const suffix = url.pathname.slice(DEPLOYMENT_ASSET_PREFIX.length);
    const slash = suffix.indexOf("/");
    const requestedBuild =
      slash !== -1 && /^\/assets\/[\w.-]+$/u.test(suffix.slice(slash))
        ? suffix.slice(0, slash)
        : "";
    let release = null;
    if (requestedBuild === manifest.current.buildId) {
      release = manifest.current;
    } else if (
      manifest.previous?.buildId === requestedBuild &&
      manifest.previous.expiresAt > Date.now()
    ) {
      release = manifest.previous;
    }
    if (release === manifest.current) {
      return await forwardRelease(request, env, release);
    }
    if (env.WebReleaseAssets && requestedBuild) {
      try {
        const asset = await fetchWebReleaseAsset(
          env.WebReleaseAssets,
          requestedBuild,
          url.pathname,
          request.method
        );
        if (asset) {
          return asset;
        }
      } catch {
        Sentry.captureException(new Error("Release asset lookup failed"));
        if (release === null) {
          return new Response(null, { headers: noStore, status: 503 });
        }
      }
    }
    return release === null
      ? reloadRequired()
      : await forwardRelease(request, env, release);
  },
} satisfies ExportedHandler<WebRouterEnv>;

export default Sentry.withSentry<WebRouterEnv>(
  (env) => ({
    ...sentryOptions(env),
    initialScope: { tags: { runtime: "web-router" } },
  }),
  {
    async fetch(request, env) {
      const response = await router.fetch(request, env);
      if (
        new URL(request.url).hostname !== "staging.quieter.email" ||
        response.status === 101
      ) {
        return response;
      }
      const result = new Response(response.body, response);
      result.headers.set("X-Robots-Tag", "noindex, nofollow");
      return result;
    },
  } satisfies ExportedHandler<WebRouterEnv>
);

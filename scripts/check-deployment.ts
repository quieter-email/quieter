/* oxlint-disable eslint/no-await-in-loop -- Keep retries ordered and bound concurrent production probes. */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";

import {
  DEPLOYMENT_ASSET_PREFIX,
  DEPLOYMENT_RELOAD_HEADER,
  DEPLOYMENT_VERSION_HEADER,
} from "@quieter/env/deployment";
import { z } from "zod";

const fetchOptions = { cache: "no-store", redirect: "error" } as const;
type ProbeHeaders = ConstructorParameters<typeof Headers>[0];

class WebVersionMismatchError extends Error {
  override name = "WebVersionMismatchError";
}

const checkRenderedPage = async (input: {
  base: URL;
  pathname: string;
  probeHeaders?: ProbeHeaders;
  publicSite: boolean;
}) => {
  const { base, pathname, probeHeaders, publicSite } = input;
  const htmlHeaders = new Headers(probeHeaders);
  htmlHeaders.set("accept", "text/html");
  const pageOptions = {
    ...fetchOptions,
    headers: htmlHeaders,
    signal: AbortSignal.timeout(15_000),
  };
  const pageUrl = new URL(pathname, base);
  if (pathname === "/site-password") {
    pageUrl.searchParams.set("returnTo", "/");
    pageUrl.searchParams.set("sitePasswordError", "false");
  }
  const requestedPage = await fetch(pageUrl, pageOptions);
  const page =
    pathname === "/site-password" &&
    probeHeaders !== undefined &&
    requestedPage.status === 404
      ? await fetch(new URL("/about", base), pageOptions)
      : requestedPage;
  const html = await page.text();
  if (
    !page.ok ||
    (publicSite && page.headers.get("x-quieter-public-site") !== "1") ||
    page.headers.get("content-type")?.includes("text/html") !== true ||
    !/<h1[\s>]/iu.test(html)
  ) {
    throw new Error(`The deployment did not render ${pathname} server-side.`);
  }
  const assets = new Set<string>();
  for (const match of html.matchAll(
    /(?:src|href)=["'](?<asset>[^"']+)["']/gu
  )) {
    const url = new URL(match.groups?.asset ?? "", base);
    if (url.origin === base.origin && /\.(?:js|css)$/u.test(url.pathname)) {
      assets.add(url.href);
    }
  }
  if (
    ![...assets].some((url) => url.endsWith(".js")) ||
    ![...assets].some((url) => url.endsWith(".css"))
  ) {
    throw new Error("SSR did not reference both JavaScript and CSS assets.");
  }
  for (const asset of assets) {
    const response = await fetch(asset, {
      ...fetchOptions,
      headers: probeHeaders,
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.arrayBuffer();
    const contentType = response.headers.get("content-type") ?? "";
    if (
      !response.ok ||
      (publicSite && response.headers.get("x-quieter-public-site") !== "1") ||
      !(asset.endsWith(".css")
        ? contentType.includes("text/css")
        : /javascript/u.test(contentType)) ||
      body.byteLength === 0
    ) {
      throw new Error(
        `A deployed asset is unavailable: ${new URL(asset).pathname}`
      );
    }
  }
};

export const checkDeployment = async (
  origin: string,
  buildId: string,
  mailUpdatesUrl?: string,
  probeHeaders?: ProbeHeaders
) => {
  const base = new URL(origin);
  const probeOptions = {
    ...fetchOptions,
    headers: probeHeaders,
    signal: AbortSignal.timeout(15_000),
  };
  const health = await fetch(new URL("/api/health", base), probeOptions);
  if (!health.ok) {
    const version = new Headers(probeHeaders).get(DEPLOYMENT_VERSION_HEADER);
    if (
      version &&
      version !== "legacy" &&
      health.status === 409 &&
      health.headers.get(DEPLOYMENT_RELOAD_HEADER) === "1"
    ) {
      throw new WebVersionMismatchError(
        `The health probe did not reach web version ${version} (HTTP 409).`
      );
    }
    throw new Error(`The server health probe failed (HTTP ${health.status}).`);
  }
  const status: unknown = await health.json().catch(() => null);
  if (
    typeof status !== "object" ||
    status === null ||
    !("buildId" in status) ||
    status.buildId !== buildId ||
    !("healthy" in status) ||
    status.healthy !== true
  ) {
    throw new Error("The expected server release is not healthy.");
  }
  const marker = await fetch(
    new URL("/assets/build-id.txt", base),
    probeOptions
  );
  const markerText = await marker.text();
  if (!marker.ok || markerText.trim() !== buildId) {
    throw new Error("Server and static assets belong to different releases.");
  }
  await checkRenderedPage({
    base,
    pathname: "/site-password",
    probeHeaders,
    publicSite: false,
  });
  if (mailUpdatesUrl) {
    const response = await fetch(mailUpdatesUrl, {
      ...fetchOptions,
      signal: AbortSignal.timeout(15_000),
    });
    await response.arrayBuffer();
    if (response.status !== 426) {
      throw new Error("The mail updates endpoint is unavailable.");
    }
  }
};

const retry = async (check: () => Promise<void>) => {
  const remaining = { other: 3, propagation: 12 };
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      const reason =
        error instanceof WebVersionMismatchError ? "propagation" : "other";
      if (remaining[reason] === 0) {
        throw error;
      }
      remaining[reason] -= 1;
      await setTimeout(5000);
    }
  }
};

export const checkDeploymentWithRetry = async (
  ...args: Parameters<typeof checkDeployment>
) => {
  await retry(async () => {
    await checkDeployment(...args);
  });
};

export const checkArchivedAssetsWithRetry = async (
  origin: string,
  output: string,
  buildId: string
) => {
  const prefix = `${DEPLOYMENT_ASSET_PREFIX}${buildId}/assets/`;
  const directory = path.join(output, "assets", prefix);
  const files = await readdir(directory);
  for (const extension of [".js", ".css"]) {
    const name = files.find((file) => file.endsWith(extension));
    if (!name) {
      throw new Error(`Missing ${extension} release assets.`);
    }
    const expected = await readFile(path.join(directory, name));
    await retry(async () => {
      const response = await fetch(new URL(prefix + name, origin), {
        ...fetchOptions,
        signal: AbortSignal.timeout(15_000),
      });
      if (
        !response.ok ||
        !expected.equals(new Uint8Array(await response.arrayBuffer()))
      ) {
        throw new Error(`The router could not serve archived asset ${name}.`);
      }
    });
  }
};

export const checkPublicSiteWithRetry = async (origin: string) => {
  const base = new URL(origin);
  await retry(async () => {
    for (const pathname of ["/home", "/privacy"]) {
      await checkRenderedPage({ base, pathname, publicSite: true });
    }
  });
};

const checkPublicApiWorkers = async (origin: string) => {
  const request = async (pathname: string) =>
    await fetch(new URL(pathname, origin), {
      ...fetchOptions,
      signal: AbortSignal.timeout(15_000),
    });
  const resource = new URL("/api/mcp", origin).href;
  const metadataPath = "/.well-known/oauth-protected-resource/api/mcp";
  const [rest, mcp] = await Promise.all([
    request("/openapi.json"),
    request("/api/mcp"),
  ]);
  if (
    !rest.ok ||
    rest.headers.get("x-quieter-public-api") !== "mail" ||
    rest.headers.get("content-type")?.includes("application/json") !== true ||
    !z
      .object({
        paths: z.object({ "/api/send": z.object({ post: z.object({}) }) }),
      })
      .safeParse(await rest.json()).success
  ) {
    throw new Error("The mail API Worker did not serve its OpenAPI document.");
  }
  const metadataUrl = /resource_metadata="(?<url>[^"]+)"/u.exec(
    mcp.headers.get("www-authenticate") ?? ""
  )?.groups?.url;
  if (
    mcp.status !== 401 ||
    mcp.headers.get("x-quieter-public-api") !== "mcp" ||
    metadataUrl !== new URL(metadataPath, origin).href
  ) {
    throw new Error("The MCP Worker advertised an unexpected OAuth challenge.");
  }
  await mcp.arrayBuffer();
  const discovery = await request(metadataPath);
  if (
    !discovery.ok ||
    discovery.headers.has("x-quieter-public-api") ||
    !z
      .object({
        authorization_servers: z.tuple([
          z.literal(new URL("/api/auth", origin).href),
        ]),
        resource: z.literal(resource),
      })
      .safeParse(await discovery.json()).success
  ) {
    throw new Error(
      "The app did not serve the OAuth metadata advertised by MCP."
    );
  }
};

if (import.meta.main) {
  const [origin, buildId, mailUpdatesUrl] = process.argv.slice(2);
  if (!origin || !buildId) {
    throw new Error(
      "Usage: check-deployment.ts <origin> <expected-build-id> [mail-updates-url] | <origin> --public-site|--public-apis"
    );
  }
  if (buildId === "--public-site") {
    await checkPublicSiteWithRetry(origin);
    process.stdout.write("Verified public site HTML and assets.\n");
  } else if (buildId === "--public-apis") {
    await retry(async () => {
      await checkPublicApiWorkers(origin);
    });
    process.stdout.write("Verified mail API and MCP Worker routing.\n");
  } else {
    await checkDeploymentWithRetry(origin, buildId, mailUpdatesUrl);
    process.stdout.write(
      `Verified server, database, SSR and assets${mailUpdatesUrl ? ", and mail updates endpoint" : ""} for ${buildId}.\n`
    );
  }
}

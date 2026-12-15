import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import { throwEnvironmentValidationError } from "./schema";

const runtimeEnv: Record<string, string | undefined> =
  typeof process === "undefined" ? {} : process.env;

export const publicEnv = createEnv({
  client: {
    VITE_LOGO_DEV_PUBLISHABLE_KEY: z.string().trim().min(1).optional(),
  },
  clientPrefix: "VITE_",
  emptyStringAsUndefined: true,
  onValidationError: throwEnvironmentValidationError,
  runtimeEnvStrict: {
    VITE_LOGO_DEV_PUBLISHABLE_KEY: runtimeEnv.VITE_LOGO_DEV_PUBLISHABLE_KEY,
  },
});

export const TERMS_VERSION = "2026-06-29";

export const DOCS_ORIGIN = "https://docs.quieter.email";

export const PUBLIC_SITE_PATHS = [
  "/about",
  "/contact",
  "/cookies",
  "/home",
  "/imprint",
  "/privacy",
  "/terms",
] as const;

export const PUBLIC_SITE_ASSET_PREFIX = "/_site/";

export const isPublicSitePath = (pathname: string) => {
  const normalizedPath = pathname.replace(/\/+$/u, "");
  return PUBLIC_SITE_PATHS.some((path) => path === normalizedPath);
};

export const fetchPublicSite = async (
  request: Request,
  site: { fetch: (request: Request) => Promise<Response> } | undefined
) => {
  const { pathname } = new URL(request.url);
  if (
    site === undefined ||
    (request.method !== "GET" && request.method !== "HEAD") ||
    (!isPublicSitePath(pathname) &&
      !pathname.startsWith(PUBLIC_SITE_ASSET_PREFIX))
  ) {
    return null;
  }
  // The site renders without a session and uses its active version.
  const headers = new Headers(
    [...request.headers].filter(
      ([name]) =>
        name !== "authorization" &&
        name !== "cookie" &&
        !name.startsWith("cloudflare-workers-version-") &&
        !name.startsWith("cf-workers-version-")
    )
  );
  const response = await site.fetch(
    new Request(request, { headers, redirect: "manual" })
  );
  const result = new Response(response.body, response);
  result.headers.set("x-quieter-public-site", "1");
  return result;
};

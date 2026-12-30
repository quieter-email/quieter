import { selfHosted, siteUrl, privacyUrl, termsUrl } from "@quieter/app/env";
import { homeMarkdown } from "@quieter/app/lib/public-home-markdown";
import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import {
  hasSitePasswordConfigured,
  hasValidAuthSessionToken,
  isSitePasswordGateEnabled,
  isValidSitePasswordToken,
  parseSiteCookies,
  previewGateDenial,
  sitePasswordCookieName,
} from "@quieter/auth/site-password";
import { withRequestDatabaseClient } from "@quieter/database/client";
import { prefersMarkdown } from "@quieter/env/http";
import { checkDeploymentDatabase } from "@quieter/orpc/deployment-health";
import {
  getRequestRateLimit,
  tooManyApiRequests,
  withApiRateLimitHeaders,
} from "@quieter/orpc/http-rate-limits";
import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";
import { waitUntil } from "cloudflare:workers";

import { buildLlmsTxt, buildSitemapXml } from "#/lib/agent-content.server";
import { withSecurityHeaders } from "#/lib/security-headers.server";
import { reportServerError } from "#/lib/server-error-reporting";
import {
  sentryFunctionErrorMiddleware,
  sentryRequestErrorMiddleware,
} from "#/lib/server-sentry-middleware";
import { deploymentFetch } from "#/lib/stale-deployment";

const sitePasswordPaths = new Set([
  "/api/auth/electron/token",
  "/api/auth/get-session",
  "/api/auth/polar/webhooks",
  "/api/internal/gmail-credentials/rotate",
  "/api/internal/imap",
  "/api/internal/scheduled-send",
  "/api/internal/mail-snooze",
  "/api/connectors/callback",
  "/api/desktop/session",
  "/api/gmail/callback",
  "/api/site-password",
  "/api/waitlist",
]);
const sitePasswordPagePath = "/site-password";
const homePagePath = "/home";
/** MCP clients reach these without the site cookie. */
const mcpOAuthPathPrefixes = [
  "/.well-known/oauth-",
  "/api/auth/oauth2/",
] as const;
const publicPathPrefixes = ["/_build/", "/assets/"];
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

const databaseMiddleware = createMiddleware().server(
  async ({ next }) =>
    await withRequestDatabaseClient(async () => await next(), {
      defer: waitUntil,
    })
);

let databaseHealthyUntil = 0;
let databaseCheck: Promise<boolean> | undefined;
const deploymentHealthMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    if (new URL(request.url).pathname !== "/api/health") {
      return await next();
    }
    const headers = { "cache-control": "no-store" };
    if (request.method !== "GET") {
      return new Response(null, {
        headers: { ...headers, allow: "GET" },
        status: 405,
      });
    }
    if (databaseHealthyUntil <= Date.now()) {
      if (databaseCheck === undefined) {
        databaseCheck = (async () => {
          try {
            await checkDeploymentDatabase();
            databaseHealthyUntil = Date.now() + 30_000;
            return true;
          } catch (error) {
            reportServerError(error, "deployment-health");
            return false;
          } finally {
            databaseCheck = undefined;
          }
        })();
        // Keep the initiating request's database I/O alive if its caller disconnects.
        waitUntil(databaseCheck);
      }
      if (!(await databaseCheck)) {
        return new Response(null, { headers, status: 503 });
      }
    }
    return Response.json(
      { buildId: __QUIETER_BUILD_ID__, healthy: true },
      { headers }
    );
  }
);

const abuseProtectionMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    const limited = await getRequestRateLimit(request);
    if (limited === null) {
      return await next();
    }
    const { policy, result } = limited;
    const { pathname } = new URL(request.url);
    if (!result.allowed) {
      return tooManyApiRequests(limited, pathname);
    }
    const downstream = await next();
    return pathname.startsWith("/api/")
      ? {
          ...downstream,
          response: withApiRateLimitHeaders(
            downstream.response,
            policy,
            result
          ),
        }
      : downstream;
  }
);

const securityHeadersMiddleware = createMiddleware().server(
  async ({ next }) => {
    const result = await next();

    return {
      ...result,
      response: withSecurityHeaders(result.response),
    };
  }
);

const agentTextResponse = (
  request: Request,
  body: string,
  contentType: string,
  maxAgeSeconds: number,
  status = 200
) => {
  const headers = new Headers({
    "cache-control":
      maxAgeSeconds > 0 ? `public, max-age=${maxAgeSeconds}` : "no-store",
    "content-type": contentType,
    vary: "Accept, Accept-Encoding",
  });

  return new Response(request.method.toUpperCase() === "HEAD" ? null : body, {
    headers,
    status,
  });
};

// Public machine-readable surfaces stay reachable even while the site
// password gate hides the application itself.
const wellKnownAgentSurfaceMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
      return await next();
    }

    const normalizedPath = normalizePathname(new URL(request.url).pathname);

    if (selfHosted) {
      switch (normalizedPath) {
        case "/home":
        case "/about":
        case "/contact":
        case "/imprint": {
          return Response.redirect(
            siteUrl ?? new URL("/auth", request.url),
            302
          );
        }
        case "/privacy":
        case "/cookies": {
          return privacyUrl
            ? Response.redirect(privacyUrl, 302)
            : new Response(null, { status: 404 });
        }
        case "/terms": {
          return termsUrl
            ? Response.redirect(termsUrl, 302)
            : new Response(null, { status: 404 });
        }
        case "/llms.txt":
        case "/sitemap.xml": {
          return new Response(null, { status: 404 });
        }
        default: {
          return await next();
        }
      }
    }

    switch (normalizedPath) {
      case "/llms.txt": {
        return agentTextResponse(
          request,
          buildLlmsTxt(),
          "text/plain; charset=utf-8",
          300
        );
      }
      case "/sitemap.xml": {
        return agentTextResponse(
          request,
          buildSitemapXml(),
          "application/xml; charset=utf-8",
          3600
        );
      }
      default: {
        return await next();
      }
    }
  }
);

// Document paths negotiate markdown for agents and always declare Vary so
// cached HTML variants are never served to a markdown request (or vice versa).
const markdownNegotiationMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
      return await next();
    }

    const normalizedPath = normalizePathname(new URL(request.url).pathname);

    if (selfHosted || normalizedPath !== "/") {
      return await next();
    }

    if (prefersMarkdown(request)) {
      return agentTextResponse(
        request,
        homeMarkdown,
        "text/markdown; charset=utf-8",
        300
      );
    }

    const result = await next();
    const headers = new Headers(result.response.headers);
    headers.append("vary", "Accept");

    return {
      ...result,
      response: new Response(result.response.body, {
        headers,
        status: result.response.status,
        statusText: result.response.statusText,
      }),
    };
  }
);

const sitePasswordMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    if (!isSitePasswordGateEnabled() || !hasSitePasswordConfigured()) {
      return await next();
    }

    const requestUrl = new URL(request.url);
    const cookies = parseSiteCookies(request.headers.get("cookie"));
    const sitePasswordCookie = cookies[sitePasswordCookieName];
    const hasValidSitePassword = isValidSitePasswordToken(sitePasswordCookie);
    const hasValidSession = await hasValidAuthSessionToken(cookies);

    if (
      requestUrl.pathname === sitePasswordPagePath &&
      (hasValidSitePassword || hasValidSession)
    ) {
      return Response.redirect(
        new URL(
          getSafeAuthReturnTo(requestUrl.searchParams.get("returnTo")) ?? "/",
          requestUrl
        ),
        302
      );
    }

    if (!shouldGatePath(requestUrl.pathname)) {
      return await next();
    }

    if (hasValidSitePassword || hasValidSession) {
      return await next();
    }

    // Unauthenticated agents never see the password wall for documents. The
    // landing page is public, so the root path forwards there; other gated
    // document paths get a real 404 with machine-readable pointers instead of
    // a bare 401, and gated API paths get JSON errors matching the OpenAPI
    // ErrorResponse schema instead of plain text.
    const requestMethod = request.method.toUpperCase();
    const normalizedPath = normalizePathname(requestUrl.pathname);

    if (
      (requestMethod === "GET" || requestMethod === "HEAD") &&
      normalizedPath === "/" &&
      !requestUrl.searchParams.has("settings")
    ) {
      return Response.redirect(getHomePageUrl(request), 302);
    }
    if (
      (requestMethod === "GET" || requestMethod === "HEAD") &&
      normalizedPath === "/auth"
    ) {
      const passwordUrl = new URL(sitePasswordPagePath, requestUrl);
      passwordUrl.searchParams.set("returnTo", `/auth${requestUrl.search}`);
      return Response.redirect(passwordUrl, 302);
    }
    const denial = previewGateDenial(request);
    if (denial !== null) {
      return denial;
    }

    if (sitePasswordCookie) {
      return redirectWithExpiredSitePasswordCookie(request);
    }

    if (shouldRedirectToHomePage(request)) {
      if (
        normalizedPath === "/console" ||
        requestUrl.searchParams.has("settings") ||
        normalizedPath.startsWith("/desktop/") ||
        normalizedPath.startsWith("/oauth/")
      ) {
        const passwordUrl = new URL(sitePasswordPagePath, requestUrl);
        passwordUrl.searchParams.set(
          "returnTo",
          `${requestUrl.pathname}${requestUrl.search}`
        );
        return Response.redirect(passwordUrl, 302);
      }
      return Response.redirect(getHomePageUrl(request), 302);
    }

    return new Response("Password required", { status: 401 });
  }
);

export const startInstance = createStart(() => ({
  functionMiddleware: [sentryFunctionErrorMiddleware],
  requestMiddleware: [
    sentryRequestErrorMiddleware,
    securityHeadersMiddleware,
    wellKnownAgentSurfaceMiddleware,
    markdownNegotiationMiddleware,
    databaseMiddleware,
    deploymentHealthMiddleware,
    abuseProtectionMiddleware,
    sitePasswordMiddleware,
    csrfMiddleware,
  ],
  serverFns: { fetch: deploymentFetch },
}));

const normalizePathname = (pathname: string) => {
  const collapsed = pathname.replaceAll(/\/{2,}/gu, "/");

  if (collapsed.length <= 1) {
    return collapsed;
  }

  return collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed;
};

const shouldGatePath = (pathname: string) => {
  const normalizedPath = normalizePathname(pathname);

  if (sitePasswordPaths.has(normalizedPath)) {
    return false;
  }

  // OAuth return URLs must not depend on the unlock cookie (SameSite / expiry edge cases).
  if (normalizedPath.startsWith("/api/auth/callback")) {
    return false;
  }

  if (normalizedPath === sitePasswordPagePath) {
    return false;
  }

  if (normalizedPath === homePagePath) {
    return false;
  }

  if (
    mcpOAuthPathPrefixes.some((pathPrefix) =>
      normalizedPath.startsWith(pathPrefix)
    )
  ) {
    return false;
  }

  return !publicPathPrefixes.some((pathPrefix) =>
    normalizedPath.startsWith(pathPrefix)
  );
};

const redirectWithExpiredSitePasswordCookie = (request: Request) => {
  const requestUrl = new URL(request.url);
  const headers = new Headers({
    "set-cookie": `${sitePasswordCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`,
  });

  if (shouldRedirectToHomePage(request)) {
    const passwordUrl = new URL(sitePasswordPagePath, requestUrl);
    passwordUrl.searchParams.set(
      "returnTo",
      `${requestUrl.pathname}${requestUrl.search}`
    );
    headers.set("location", passwordUrl.toString());

    return new Response(null, { headers, status: 302 });
  }

  return new Response("Password required", { headers, status: 401 });
};

const shouldRedirectToHomePage = (request: Request) =>
  request.method === "GET" &&
  (request.headers.get("accept") ?? "").includes("text/html");

const getHomePageUrl = (request: Request) => {
  const requestUrl = new URL(request.url);
  const homePageUrl = new URL(homePagePath, requestUrl);

  return homePageUrl;
};

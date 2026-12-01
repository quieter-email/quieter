import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { serverEnv } from "@quieter/env/server";

// oxlint-disable-next-line sonarjs/no-hardcoded-passwords -- Public cookie name.
export const sitePasswordCookieName = "quieter_site_unlock";
export const sitePasswordMaxAgeSeconds = 60 * 60 * 24 * 400;

export const isSitePasswordGateEnabled = () =>
  serverEnv.NODE_ENV !== "development";

const timingSafeEqualString = (actual: string, expected: string) => {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);

  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
};

const formatSessionCookie = (cookies: Record<string, string>) => {
  const sessionCookie =
    cookies["__Secure-better-auth.session_token"] ??
    cookies["better-auth.session_token"];
  const cookieName = cookies["__Secure-better-auth.session_token"]
    ? "__Secure-better-auth.session_token"
    : "better-auth.session_token";
  return `${cookieName}=${sessionCookie}`;
};

const getSitePassword = () => serverEnv.APP_SITE_PASSWORD ?? "";

const getSigningSecret = () => {
  const configuredSecret = serverEnv.BETTER_AUTH_SECRET ?? "";
  return configuredSecret.length > 0 ? configuredSecret : getSitePassword();
};

export const hasSitePasswordConfigured = () => getSitePassword().length > 0;

export const getSitePasswordToken = () => {
  const password = getSitePassword();
  const signingSecret = getSigningSecret();

  if (!password || !signingSecret) {
    return null;
  }

  return createHash("sha256")
    .update(`${password}:${signingSecret}`)
    .digest("base64url");
};

export const isCorrectSitePassword = (password: string) => {
  const expectedPassword = getSitePassword();

  if (!expectedPassword) {
    return false;
  }

  return timingSafeEqualString(password, expectedPassword);
};

export const isValidSitePasswordToken = (token: string | undefined) => {
  const expectedToken = getSitePasswordToken();

  if (
    expectedToken === null ||
    expectedToken === "" ||
    token === undefined ||
    token === ""
  ) {
    return false;
  }

  return timingSafeEqualString(token, expectedToken);
};

export const hasValidAuthSessionToken = async (
  cookies: Record<string, string>,
  secret = serverEnv.BETTER_AUTH_SECRET
) => {
  if (secret === null || secret === undefined || secret === "") {
    return false;
  }

  const signedToken =
    cookies["__Secure-better-auth.session_token"] ??
    cookies["better-auth.session_token"];
  const separatorIndex = signedToken?.lastIndexOf(".") ?? -1;
  if (!signedToken || separatorIndex <= 0) {
    return false;
  }

  const token = signedToken.slice(0, separatorIndex);
  const signature = signedToken.slice(separatorIndex + 1);
  const expectedSignature = createHmac("sha256", secret)
    .update(token)
    .digest("base64");

  // Reject tampered cookies first
  if (!timingSafeEqualString(signature, expectedSignature)) {
    return false;
  }

  // Validate that the session is actually live in the database
  try {
    const { getSessionWithOrganization } =
      await import("@quieter/auth/session");
    const headers = new Headers();
    headers.set("cookie", formatSessionCookie(cookies));
    const session = await getSessionWithOrganization(headers);
    return (
      session !== null &&
      session !== undefined &&
      session.user !== null &&
      session.user !== undefined &&
      session.session !== null &&
      session.session !== undefined
    );
  } catch {
    return false;
  }
};

export const parseSiteCookies = (cookieHeader: string | null) => {
  const cookies: Record<string, string> = {};

  if (cookieHeader === null || cookieHeader === "") {
    return cookies;
  }

  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.split("=");
    const name = rawName?.trim();

    if (!name) {
      continue;
    }

    const value = rawValue.join("=").trim();

    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }

  return cookies;
};

const magicLinkVerifyPath = "/api/auth/magic-link/verify";
const magicLinkResumeLifetimeSeconds = 300;

export const magicLinkResumeCookie = {
  maxAge: magicLinkResumeLifetimeSeconds,
  name: "quieter_preview_magic_link",
  path: "/api/site-password",
} as const;

export const createPreviewMagicLinkUrl = (verifyUrl: string) => {
  const secret = serverEnv.BETTER_AUTH_SECRET;
  if (!isSitePasswordGateEnabled() || !hasSitePasswordConfigured() || !secret) {
    return verifyUrl;
  }

  const url = new URL(verifyUrl);
  const target = `${url.pathname}${url.search}`;
  if (url.pathname !== magicLinkVerifyPath || !url.searchParams.get("token")) {
    throw new Error("Cannot resume this sign-in URL.");
  }
  const expiresAt =
    Math.floor(Date.now() / 1000) + magicLinkResumeLifetimeSeconds;
  const encoded = Buffer.from(target).toString("base64url");
  const payload = `${expiresAt}.${encoded}`;
  const signature = createHmac("sha256", secret)
    .update(`quieter:preview-magic-link:v1:${payload}`)
    .digest("base64url");

  const resume = new URL(magicLinkResumeCookie.path, url.origin);
  resume.searchParams.set("magicLink", `${payload}.${signature}`);
  return resume.toString();
};

export const getPreviewMagicLinkTarget = (value: string | undefined) => {
  const secret = serverEnv.BETTER_AUTH_SECRET;
  if (!value || value.length > 3800 || !secret) {
    return null;
  }

  const [expiresAt, encoded, signature, ...rest] = value.split(".");
  if (!expiresAt || !encoded || !signature || rest.length > 0) {
    return null;
  }
  const expiry = Number(expiresAt);
  if (!Number.isSafeInteger(expiry) || expiry * 1000 <= Date.now()) {
    return null;
  }
  const expected = createHmac("sha256", secret)
    .update(`quieter:preview-magic-link:v1:${expiresAt}.${encoded}`)
    .digest("base64url");
  if (!timingSafeEqualString(signature, expected)) {
    return null;
  }

  const target = Buffer.from(encoded, "base64url").toString("utf-8");
  return target.startsWith(`${magicLinkVerifyPath}?`) ? target : null;
};

// Known AI crawler and agent user agents that should reach public marketing
// content even while the site password gate is enabled. Matched as lowercase
// substrings; every token is distinctive enough to avoid user-facing collisions.
const aiCrawlerTokens = [
  "amazonbot",
  "anthropic-ai",
  "applebot",
  "bytespider",
  "ccbot",
  "chatgpt-user",
  "claudebot",
  "cohere-ai",
  "deepseekbot",
  "diffbot",
  "google-extended",
  "gptbot",
  "is-agentic",
  "meta-externalagent",
  "oai-searchbot",
  "omgili",
  "ora-agent",
  "perplexity-user",
  "perplexitybot",
  "youbot",
] as const;

const aiCrawlerRegExp = new RegExp(`(?:${aiCrawlerTokens.join("|")})`, "u");

const isAiCrawlerUserAgent = (userAgent: string | null | undefined) =>
  userAgent === null || userAgent === undefined
    ? false
    : aiCrawlerRegExp.test(userAgent.toLowerCase());

export const isAiCrawlerRequest = (request: Request) =>
  isAiCrawlerUserAgent(request.headers.get("user-agent"));

const siteUrl = "https://quieter.email";

const agentNotFoundMarkdown = `404 Not found

This path does not exist on quieter.

- Machine-readable index: ${siteUrl}/llms.txt
- Public pages: ${siteUrl}/sitemap.xml
- API specification: ${siteUrl}/openapi.json
- Landing page: ${siteUrl}/home
`;

export const previewGateDenial = (request: Request): Response | null => {
  const reading = request.method === "GET" || request.method === "HEAD";
  if (reading && isAiCrawlerRequest(request)) {
    return new Response(agentNotFoundMarkdown, {
      headers: { "content-type": "text/markdown; charset=utf-8" },
      status: 404,
    });
  }
  if (new URL(request.url).pathname.startsWith("/api/")) {
    return Response.json(
      { error: reading ? "Not found." : "Password required." },
      { headers: { vary: "Accept" }, status: reading ? 404 : 401 }
    );
  }
  return null;
};

export const getPreviewApiDenial = async (request: Request) => {
  if (!isSitePasswordGateEnabled() || !hasSitePasswordConfigured()) {
    return null;
  }
  const cookies = parseSiteCookies(request.headers.get("cookie"));
  if (
    isValidSitePasswordToken(cookies[sitePasswordCookieName]) ||
    (await hasValidAuthSessionToken(cookies))
  ) {
    return null;
  }
  return previewGateDenial(request);
};

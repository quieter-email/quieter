import { createHash, timingSafeEqual } from "node:crypto";

import { getClientNetwork } from "@quieter/database/rate-limit";
import { serverEnv } from "@quieter/env/server";
import {
  ACCOUNT_API_PATH,
  AGENT_INBOXES_API_PATH,
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  MCP_API_PATH,
  readApiBearerToken,
  SEND_API_PATH,
} from "@quieter/mail/public-api";
import { reportError } from "@quieter/observability";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import {
  ORPC_BATCH_COUNT_HEADER,
  ORPC_BATCH_ENDPOINT,
  ORPC_BATCH_MAX_SIZE,
} from "@quieter/orpc/batching";

import { isAuthenticatedImapGateway } from "./managed-mail/imap/config";

/** Our own sign-in and billing emails share one sender, so they get more room. */
export const SYSTEM_MAIL_RATE_LIMIT = { limit: 1200, windowMs: 60_000 };

const digest = (value: string) => createHash("sha256").update(value).digest();

export const isSystemMailRequest = (headers: Headers) => {
  const expected = serverEnv.QUIETER_MAIL_API_KEY ?? "";
  const token = readApiBearerToken(headers) ?? "";
  return expected !== "" && timingSafeEqual(digest(token), digest(expected));
};

const readRateLimitBuckets = new Map<
  string,
  { count: number; expiresAt: number }
>();
const fallbackRateLimitBuckets = new Map<
  string,
  { count: number; expiresAt: number }
>();

const getRateLimitPolicy = (
  pathname: string,
  isRead: boolean,
  headers: Headers
) => {
  if (
    isRead &&
    (pathname === "/api/auth/get-session" ||
      pathname === "/api/desktop/session")
  ) {
    return { group: "auth-session", limit: 300, windowMs: 60_000 };
  }
  if (isRead && pathname === "/api/auth/oauth2/authorize") {
    return { group: "oauth-authorize", limit: 60, windowMs: 60_000 };
  }
  if (isRead && pathname.startsWith("/api/auth/")) {
    return { group: "auth-read", limit: 120, windowMs: 60_000 };
  }
  if (pathname === "/api/auth/oauth2/register") {
    return { group: "oauth-register", limit: 30, windowMs: 10 * 60_000 };
  }
  // Hosted MCP clients refresh tokens for many accounts from shared addresses.
  if (
    pathname === "/api/auth/oauth2/token" ||
    pathname === "/api/auth/oauth2/revoke" ||
    pathname === "/api/auth/oauth2/introspect"
  ) {
    return { group: "oauth-token", limit: 300, windowMs: 60_000 };
  }
  if (pathname.startsWith("/api/auth")) {
    return { group: "auth", limit: 20, windowMs: 60_000 };
  }
  if (pathname === "/api/waitlist") {
    return { group: "waitlist-ingress", limit: 60, windowMs: 60_000 };
  }
  if (
    pathname.startsWith(`${AGENT_INBOXES_API_PATH}/`) ||
    (pathname === MCP_API_PATH &&
      readApiBearerToken(headers)?.startsWith("qai_") === true)
  ) {
    return { group: "agent-inbox-ip", limit: 240, windowMs: 60_000 };
  }
  if (
    pathname === SEND_API_PATH ||
    (pathname === MCP_API_PATH && headers.has(API_VERSION_HEADER))
  ) {
    return isSystemMailRequest(headers)
      ? { group: "system-send", ...SYSTEM_MAIL_RATE_LIMIT }
      : { group: "send", limit: 60, windowMs: 60_000 };
  }
  if (pathname === MCP_API_PATH) {
    return { group: "mcp", limit: 1200, windowMs: 60_000 };
  }
  if (pathname.includes("/chat")) {
    return { group: "chat", limit: 120, windowMs: 60_000 };
  }
  return { group: "default", limit: 600, windowMs: 60_000 };
};

export const getRequestClientAddress = (headers: Headers) =>
  getClientNetwork(
    headers.get("cf-connecting-ip")?.trim() ||
      (serverEnv.NODE_ENV === "development"
        ? headers.get("x-forwarded-for")?.split(",")[0]?.trim()
        : undefined) ||
      "unknown"
  );

const consumeMemoryRateLimit = (
  buckets: typeof fallbackRateLimitBuckets,
  input: {
    cost: number;
    key: string;
    limit: number;
    windowMs: number;
  }
) => {
  const now = Date.now();
  if (buckets.size >= 1000) {
    for (const [key, candidate] of buckets) {
      if (candidate.expiresAt <= now) {
        buckets.delete(key);
      }
    }
    if (!buckets.has(input.key) && buckets.size >= 1000) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(now + input.windowMs),
      };
    }
  }
  const existing = buckets.get(input.key);
  const bucket =
    !existing || existing.expiresAt <= now
      ? { count: input.cost, expiresAt: now + input.windowMs }
      : {
          count: Math.min(existing.count + input.cost, input.limit + 1),
          expiresAt: existing.expiresAt,
        };

  buckets.set(input.key, bucket);

  return {
    allowed: bucket.count <= input.limit,
    remaining: Math.max(0, input.limit - bucket.count),
    resetAt: new Date(bucket.expiresAt),
  };
};

const consumeRequestRateLimit = async (
  request: Request,
  policy: ReturnType<typeof getRateLimitPolicy>,
  cost: number
) => {
  const clientAddress = getRequestClientAddress(request.headers);
  const input = {
    cost,
    key: `${policy.group}:${clientAddress}`,
    limit: policy.limit,
    windowMs: policy.windowMs,
  };
  try {
    return { policy, result: await consumeRateLimit(input) };
  } catch (error) {
    reportError(error, { boundary: "rate-limit" });
    return {
      policy,
      result: consumeMemoryRateLimit(fallbackRateLimitBuckets, input),
    };
  }
};

export const getWaitlistSubmissionRateLimit = async (request: Request) =>
  await consumeRequestRateLimit(
    request,
    { group: "waitlist", limit: 5, windowMs: 60 * 60_000 },
    1
  );

/**
 * App reads are counted in memory. A database write for every read would cost
 * more than most of the reads it protects.
 */
const consumeReadRateLimit = (headers: Headers) => {
  const policy = { group: "read", limit: 1200, windowMs: 60_000 };
  const key = getRequestClientAddress(headers);
  if (readRateLimitBuckets.size >= 1000 && !readRateLimitBuckets.has(key)) {
    const now = Date.now();
    for (const [other, { expiresAt }] of readRateLimitBuckets) {
      if (expiresAt <= now) {
        readRateLimitBuckets.delete(other);
      }
    }
    // Many people at once must not lock out the next one.
    if (readRateLimitBuckets.size >= 1000) {
      readRateLimitBuckets.clear();
    }
  }
  const result = consumeMemoryRateLimit(readRateLimitBuckets, {
    ...policy,
    cost: 1,
    key,
  });
  return result.allowed ? null : { policy, result };
};

export const getRequestRateLimit = async (request: Request) => {
  const pathname = new URL(request.url).pathname.replace(/\/+$/u, "");
  const isRead = request.method === "GET" || request.method === "HEAD";
  const requiresPreAuthReadLimit =
    pathname === MCP_API_PATH ||
    pathname === "/api/desktop/session" ||
    pathname.startsWith("/api/auth/");
  if (isRead && pathname.startsWith("/api/orpc/")) {
    return consumeReadRateLimit(request.headers);
  }
  if (
    (isRead && !requiresPreAuthReadLimit) ||
    request.method === "OPTIONS" ||
    (pathname === "/api/auth/polar/webhooks" &&
      (serverEnv.QUIETER_SELF_HOSTED !== true ||
        serverEnv.QUIETER_SELF_HOST_BUSINESS === true)) ||
    (pathname === "/api/internal/imap" &&
      request.method === "POST" &&
      isAuthenticatedImapGateway(request)) ||
    pathname === "/api/internal/mail-snooze" ||
    pathname === "/api/internal/scheduled-send"
  ) {
    return null;
  }
  let cost = 1;
  if (
    pathname === `/api/orpc${ORPC_BATCH_ENDPOINT}` &&
    request.method === "POST" &&
    request.headers.get("x-orpc-batch") === "buffered"
  ) {
    // The RPC handler requires an exact body count before dispatching any item.
    const declaredCount = request.headers.get(ORPC_BATCH_COUNT_HEADER);
    const count = Number(declaredCount);
    if (
      Number.isSafeInteger(count) &&
      count > 0 &&
      count <= ORPC_BATCH_MAX_SIZE &&
      String(count) === declaredCount
    ) {
      cost = count;
    }
  }
  return await consumeRequestRateLimit(
    request,
    getRateLimitPolicy(pathname, isRead, request.headers),
    cost
  );
};

// Attaches RFC 9331-style rate limit headers so API clients can self-throttle.
export const withApiRateLimitHeaders = (
  response: Response,
  policy: { limit: number; windowMs: number },
  result: { remaining: number; resetAt: Date },
  now = new Date()
) => {
  if (response.headers.has("ratelimit-policy")) {
    return response;
  }
  const headers = new Headers(response.headers);
  const resetSeconds = Math.max(
    1,
    Math.ceil((result.resetAt.getTime() - now.getTime()) / 1000)
  );

  headers.set(
    "ratelimit",
    `limit=${policy.limit}, remaining=${result.remaining}, reset=${resetSeconds}`
  );
  headers.set(
    "ratelimit-policy",
    `${policy.limit};w=${Math.ceil(policy.windowMs / 1000)}`
  );
  headers.set("ratelimit-limit", String(policy.limit));
  headers.set("ratelimit-remaining", String(result.remaining));
  headers.set("ratelimit-reset", String(resetSeconds));

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

export const tooManyApiRequests = (
  limit: {
    policy: { limit: number; windowMs: number };
    result: { remaining: number; resetAt: Date };
  },
  pathname?: string
) => {
  const retryAfter = Math.max(
    1,
    Math.ceil((limit.result.resetAt.getTime() - Date.now()) / 1000)
  );
  const path = pathname?.replace(/\/+$/u, "");
  const accountOperation = path?.startsWith(`${ACCOUNT_API_PATH}/`) === true;
  const headers = new Headers({ "retry-after": String(retryAfter) });
  const message = "Too many requests. Try again shortly.";
  if (accountOperation) {
    headers.set("cache-control", "private, no-store");
    headers.set(API_VERSION_HEADER, API_COMPATIBILITY_DATE);
  }
  const body = accountOperation
    ? {
        error: {
          code: "RATE_LIMITED",
          message,
          retryAfterMs: retryAfter * 1000,
        },
      }
    : { code: "rate_limited", error: message };
  return withApiRateLimitHeaders(
    Response.json(body, { headers, status: 429 }),
    limit.policy,
    limit.result
  );
};

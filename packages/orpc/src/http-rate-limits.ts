import { serverEnv } from "@quieter/env/server";
import {
  API_VERSION_HEADER,
  getMailApiRoute,
  MCP_API_PATH,
} from "@quieter/mail/public-api";
import type { MailApiRoute } from "@quieter/mail/public-api";
import { reportError } from "@quieter/observability";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import {
  ORPC_BATCH_COUNT_HEADER,
  ORPC_BATCH_ENDPOINT,
  ORPC_BATCH_MAX_SIZE,
} from "@quieter/orpc/batching";

const fallbackRateLimitBuckets = new Map<
  string,
  { count: number; expiresAt: number }
>();

const credentialedMailApiKinds = new Set<MailApiRoute["kind"]>([
  "message",
  "send",
  "send-status",
  "suppressions",
]);

const getRateLimitPolicy = (
  pathname: string,
  method: string,
  headers: Headers,
  mailApiRoute: MailApiRoute | null
) => {
  const isRead = method === "GET" || method === "HEAD";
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
    (mailApiRoute !== null &&
      credentialedMailApiKinds.has(mailApiRoute.kind)) ||
    (pathname === MCP_API_PATH && headers.has(API_VERSION_HEADER))
  ) {
    return { group: "send", limit: 60, windowMs: 60_000 };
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
  headers.get("cf-connecting-ip")?.trim() ||
  (serverEnv.NODE_ENV === "development"
    ? headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    : undefined) ||
  "unknown";

const consumeFallbackRateLimit = (input: {
  cost: number;
  key: string;
  limit: number;
  windowMs: number;
}) => {
  const now = Date.now();
  if (fallbackRateLimitBuckets.size >= 1000) {
    for (const [key, candidate] of fallbackRateLimitBuckets) {
      if (candidate.expiresAt <= now) {
        fallbackRateLimitBuckets.delete(key);
      }
    }
    if (
      !fallbackRateLimitBuckets.has(input.key) &&
      fallbackRateLimitBuckets.size >= 1000
    ) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: new Date(now + input.windowMs),
      };
    }
  }
  const existing = fallbackRateLimitBuckets.get(input.key);
  const bucket =
    !existing || existing.expiresAt <= now
      ? { count: input.cost, expiresAt: now + input.windowMs }
      : {
          count: Math.min(existing.count + input.cost, input.limit + 1),
          expiresAt: existing.expiresAt,
        };

  fallbackRateLimitBuckets.set(input.key, bucket);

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
    return { policy, result: consumeFallbackRateLimit(input) };
  }
};

export const getWaitlistSubmissionRateLimit = async (request: Request) =>
  await consumeRequestRateLimit(
    request,
    { group: "waitlist", limit: 5, windowMs: 60 * 60_000 },
    1
  );

export const getRequestRateLimit = async (request: Request) => {
  const pathname = new URL(request.url).pathname.replace(/\/+$/u, "");
  const mailApiRoute = getMailApiRoute(pathname);
  const isCredentialedPublicApi =
    pathname === MCP_API_PATH ||
    (mailApiRoute !== null && credentialedMailApiKinds.has(mailApiRoute.kind));
  const isDatabaseBackedAuthRead =
    ["GET", "HEAD"].includes(request.method) &&
    (pathname === "/api/desktop/session" || pathname.startsWith("/api/auth/"));
  if (
    (["GET", "HEAD"].includes(request.method) &&
      !isCredentialedPublicApi &&
      !isDatabaseBackedAuthRead) ||
    request.method === "OPTIONS" ||
    pathname === "/api/auth/polar/webhooks" ||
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
    getRateLimitPolicy(pathname, request.method, request.headers, mailApiRoute),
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

export const tooManyApiRequests = (limit: {
  policy: { limit: number; windowMs: number };
  result: { remaining: number; resetAt: Date };
}) =>
  withApiRateLimitHeaders(
    Response.json(
      { code: "rate_limited", error: "Too many requests. Try again shortly." },
      {
        headers: {
          "Retry-After": String(
            Math.max(
              1,
              Math.ceil((limit.result.resetAt.getTime() - Date.now()) / 1000)
            )
          ),
        },
        status: 429,
      }
    ),
    limit.policy,
    limit.result
  );

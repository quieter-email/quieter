import {
  oauthProvider,
  verifyOAuthQueryParams,
} from "@better-auth/oauth-provider";
import type { StoreTokenType } from "@better-auth/oauth-provider";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mcpEventSubscription,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { betterAuth } from "better-auth";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  sessionMiddleware,
} from "better-auth/api";
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { createAuthDatabase } from "./auth-database";
import {
  disconnectMcpClient,
  fullMcpAccess,
  hashMcpToken,
  listMcpConnections,
  MCP_ACCESS_TOKEN_PREFIX,
  MCP_ACCOUNT_SCOPE,
  MCP_MAIL_SCOPE,
  MCP_OFFLINE_SCOPE,
  mcpAccessSchema,
  mcpAuthBaseUrl,
  mcpResourceUrl,
  resolveMcpScope,
  revokeMcpGrant,
} from "./mcp";

export const MCP_LOGIN_PATH = "/oauth/login";
export const MCP_CONSENT_PATH = "/oauth/consent";

const AUTH_BASE_PATH = "/api/auth";
const OAUTH_BASE_PATH = `${AUTH_BASE_PATH}/oauth2`;
const AUTHORIZATION_SERVER_METADATA_PATH = `/.well-known/oauth-authorization-server${AUTH_BASE_PATH}`;
const PROTECTED_RESOURCE_METADATA_PATH =
  "/.well-known/oauth-protected-resource";
const SCOPES = [MCP_MAIL_SCOPE, MCP_ACCOUNT_SCOPE, MCP_OFFLINE_SCOPE];
const DEFAULT_SCOPES = [MCP_MAIL_SCOPE, MCP_OFFLINE_SCOPE];
const EXPIRED_TOKEN_MS = 24 * 60 * 60 * 1000;
const ABANDONED_CLIENT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Called by MCP clients themselves, from servers and from other web origins.
 * They authenticate with codes and client credentials, never with cookies.
 */
const CLIENT_ENDPOINTS = new Set([
  `${OAUTH_BASE_PATH}/introspect`,
  `${OAUTH_BASE_PATH}/register`,
  `${OAUTH_BASE_PATH}/revoke`,
  `${OAUTH_BASE_PATH}/token`,
]);

const consentResponseSchema = z.object({ url: z.string() });
const authorizeRedirectSchema = consentResponseSchema.extend({
  redirect: z.literal(true),
});
const consentRequestSchema = z.object({
  expectedUserId: z.string(),
  oauth_query: z.string().min(1).max(8192),
});
const consentDecisionSchema = z.discriminatedUnion("accept", [
  consentRequestSchema.extend({ accept: z.literal(false) }),
  consentRequestSchema.extend({
    accept: z.literal(true),
    access: mcpAccessSchema,
    scope: z.string().optional(),
  }),
]);

export type ListMcpConsentMailboxes = (
  userId: string
) => Promise<{ email: string; id: string; name: string | null }[]>;

class RejectedMcpConsentError extends Error {
  readonly response: Response;

  constructor(response: Response) {
    super("MCP authorization did not issue a code.");
    this.name = "RejectedMcpConsentError";
    this.response = response;
  }
}

const corsHeaders = {
  "access-control-allow-headers":
    "Authorization, Content-Type, MCP-Protocol-Version",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-allow-origin": "*",
  "access-control-max-age": "86400",
};

const connectionsPlugin = (listMailboxes?: ListMcpConsentMailboxes) =>
  ({
    endpoints: {
      disconnectMcpClient: createAuthEndpoint(
        "/oauth2/disconnect",
        {
          body: z.object({ clientId: z.string().min(1) }),
          method: "POST",
          use: [sessionMiddleware],
        },
        async (ctx) => {
          await disconnectMcpClient({
            clientId: ctx.body.clientId,
            userId: ctx.context.session.user.id,
          });
          return await ctx.json({ disconnected: true });
        }
      ),
      editMcpPermissions: createAuthEndpoint(
        "/oauth2/permissions",
        {
          body: z.object({
            access: mcpAccessSchema,
            consentId: z.string().min(1),
            updatedAt: z.coerce.date(),
          }),
          method: "POST",
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const { access, consentId, updatedAt } = ctx.body;
          const userId = ctx.context.session.user.id;
          if (!listMailboxes) {
            throw new APIError("NOT_FOUND");
          }
          if (access.mailboxes.kind === "selected") {
            const mailboxes = await listMailboxes(userId);
            const allowed = new Set(mailboxes.map(({ id }) => id));
            if (!access.mailboxes.ids.every((id) => allowed.has(id))) {
              throw new APIError("CONFLICT", {
                message: "Your mailboxes changed. Reopen permissions.",
              });
            }
          }
          const [saved] = await db
            .update(oauthConsent)
            .set({ mcpAccess: access, updatedAt: new Date() })
            .where(
              and(
                eq(oauthConsent.id, consentId),
                eq(oauthConsent.userId, userId),
                eq(oauthConsent.updatedAt, updatedAt)
              )
            )
            .returning({ id: oauthConsent.id });
          if (saved === undefined) {
            throw new APIError("CONFLICT", {
              message: "This connection changed. Reopen permissions.",
            });
          }
          return await ctx.json({ saved: true });
        }
      ),
      listMcpConnections: createAuthEndpoint(
        "/oauth2/connections",
        { method: "GET", use: [sessionMiddleware] },
        async (ctx) =>
          await ctx.json(await listMcpConnections(ctx.context.session.user.id))
      ),
    },
    id: "mcp-connections",
  }) satisfies BetterAuthPlugin;

const dynamicMcpClientSchema = z.object({
  clientCredentialsScopes: z.tuple([]),
  clientDiscoveryId: z.null(),
  referenceId: z.null(),
  scopes: z
    .array(z.enum(SCOPES))
    .refine(
      (scopes) =>
        scopes.includes(MCP_OFFLINE_SCOPE) && resolveMcpScope(scopes) !== null
    ),
  skipConsent: z.literal(false).nullable(),
  userId: z.null(),
});

// Better Auth checks the capabilities saved at registration again at token
// exchange. Older registrations stored only the defaults available then.
const createMcpDatabase =
  (database: DatabaseExecutor, useDefaultScopes: boolean) =>
  (options: BetterAuthOptions) => {
    const adapter = createAuthDatabase(database)(options);
    return {
      ...adapter,
      findOne: async <Row>(input: Parameters<typeof adapter.findOne>[0]) => {
        const row = await adapter.findOne<Row>(input);
        if (input.model !== "oauthClient" || row === null) {
          return row;
        }
        const client = dynamicMcpClientSchema.safeParse(row);
        if (
          !client.success ||
          (useDefaultScopes && !client.data.scopes.includes(MCP_MAIL_SCOPE))
        ) {
          return row;
        }
        return { ...row, scopes: useDefaultScopes ? DEFAULT_SCOPES : SCOPES };
      },
    };
  };

/**
 * Built per request. The provider reads the database while initializing, and a
 * Worker must not await database work started by another request.
 */
const createMcpAuth = ({
  database = db,
  hash = hashMcpToken,
  listMailboxes,
  referenceId,
  useDefaultScopes = false,
}: {
  database?: DatabaseExecutor;
  hash?: (token: string, type: StoreTokenType) => Promise<string>;
  listMailboxes?: ListMcpConsentMailboxes;
  referenceId?: string;
  useDefaultScopes?: boolean;
} = {}) =>
  betterAuth({
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    baseURL: mcpAuthBaseUrl(),
    database: createMcpDatabase(database, useDefaultScopes),
    plugins: [
      oauthProvider({
        accessTokenExpiresIn: 60 * 60,
        advertisedMetadata: {
          token_endpoint_auth_methods_supported: [
            "none",
            "client_secret_basic",
            "client_secret_post",
          ],
        },
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // Managing clients and resources over HTTP is not offered to accounts.
        clientPrivileges: () => false,
        clientRegistrationAllowedScopes: SCOPES,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultResources: [mcpResourceUrl()],
        clientRegistrationDefaultScopes: DEFAULT_SCOPES,
        consentPage: MCP_CONSENT_PATH,
        customTokenResponseFields: async ({ verificationValue }) => {
          if (verificationValue) {
            const { query, referenceId: grant, userId } = verificationValue;
            // Keep the grant alive until the exchange commits. An outstanding
            // code must never issue tokens for a replacement connection.
            const [current] = await database
              .select({ id: oauthConsent.id })
              .from(oauthConsent)
              .where(
                and(
                  eq(oauthConsent.clientId, query.client_id),
                  eq(oauthConsent.userId, userId),
                  grant === undefined
                    ? isNull(oauthConsent.referenceId)
                    : eq(oauthConsent.referenceId, grant)
                )
              )
              .for("share");
            if (current === undefined) {
              throw new APIError("BAD_REQUEST", {
                error: "invalid_grant",
                error_description: "This connection is no longer authorized.",
              });
            }
          }
          return {};
        },
        disableJwtPlugin: true,
        enforcePerClientResources: true,
        grantTypes: ["authorization_code", "refresh_token"],
        loginPage: MCP_LOGIN_PATH,
        postLogin: {
          consentReferenceId: () => referenceId,
          page: MCP_CONSENT_PATH,
          shouldRedirect: () => false,
        },
        prefix: {
          opaqueAccessToken: MCP_ACCESS_TOKEN_PREFIX,
          refreshToken: "qrt_",
        },
        refreshTokenExpiresIn: 30 * 24 * 60 * 60,
        // Retried refreshes get the same response instead of losing the grant.
        refreshTokenReuseInterval: 30,
        resourceSeedScope: "process",
        resources: [mcpResourceUrl()],
        scopes: SCOPES,
        storeTokens: { hash },
      }),
      connectionsPlugin(listMailboxes),
    ],
    // The edge applies shared, database-backed limits to these paths.
    rateLimit: { enabled: false },
    secret: serverEnv.BETTER_AUTH_SECRET,
    trustedOrigins: [mcpAuthBaseUrl()],
  });

const withCors = (response: Response) => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

const metadataResponse = (request: Request, body: unknown) =>
  withCors(
    new Response(request.method === "HEAD" ? null : JSON.stringify(body), {
      headers: {
        "cache-control": "public, max-age=300",
        "content-type": "application/json",
      },
    })
  );

/**
 * The provider appends the signed authorization request to its page URLs. One
 * opaque parameter keeps the router from reparsing and reordering it.
 */
const toPageUrl = (location: string) => {
  const url = new URL(location, mcpAuthBaseUrl());
  if (
    url.origin !== mcpAuthBaseUrl() ||
    (url.pathname !== MCP_LOGIN_PATH && url.pathname !== MCP_CONSENT_PATH)
  ) {
    return location;
  }
  return `${url.pathname}?request=${Buffer.from(url.search.slice(1)).toString("base64url")}`;
};

const decodeAuthorizationRequest = (request: string) =>
  Buffer.from(request, "base64url").toString("utf-8");

const parseScopes = (scope: string | null) => [
  ...new Set(scope?.split(" ").filter(Boolean)),
];

const missingMcpScope = () =>
  Response.json(
    {
      error: "invalid_scope",
      error_description:
        "Request mail or account access to connect to Quieter.",
    },
    { status: 400 }
  );

const handleAuthorize = async (request: Request) => {
  const url = new URL(request.url);
  // Client names are self-asserted, so every grant is confirmed by the person.
  const requiresLogin = url.searchParams
    .get("prompt")
    ?.split(" ")
    .includes("login");
  url.searchParams.set(
    "prompt",
    requiresLogin === true ? "login consent" : "consent"
  );
  if (!url.searchParams.has("resource")) {
    url.searchParams.set("resource", mcpResourceUrl());
  }
  const requested = url.searchParams.getAll("scope");
  if (requested.length > 1) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const scopes = parseScopes(requested[0]?.trim() ?? null);
  if (scopes.length === 0) {
    url.searchParams.delete("scope");
  } else if (scopes.length === 1 && scopes[0] === MCP_OFFLINE_SCOPE) {
    return missingMcpScope();
  } else {
    url.searchParams.set("scope", scopes.join(" "));
  }
  const response = await createMcpAuth({
    useDefaultScopes: scopes.length === 0,
  }).handler(new Request(url, { headers: request.headers }));
  const location = response.headers.get("location");
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  if (location !== null) {
    headers.set("location", toPageUrl(location));
  } else if (
    response.ok &&
    headers.get("content-type")?.includes("application/json") === true
  ) {
    const redirect = authorizeRedirectSchema.safeParse(
      await response.clone().json()
    );
    if (redirect.success) {
      headers.set("location", toPageUrl(redirect.data.url));
      headers.delete("content-type");
      headers.delete("content-length");
      return new Response(null, { headers, status: 302 });
    }
  }
  return new Response(response.body, { headers, status: response.status });
};

export const handleMcpConsent = async (
  request: Request,
  listMailboxes: ListMcpConsentMailboxes
) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return new Response("Not Found", { status: 404 });
  }
  const mcpAuth = createMcpAuth();
  const parsed = consentDecisionSchema.safeParse(
    await request
      .clone()
      .json()
      .catch(() => null)
  );
  if (!parsed.success) {
    return Response.json(
      { message: "Invalid connection request. Start again from the app." },
      { status: 400 }
    );
  }
  const session = await mcpAuth.api.getSession({ headers: request.headers });
  if (session?.user.id !== parsed.data.expectedUserId) {
    return Response.json(
      {
        message:
          "The signed-in account changed. Reopen the connection request.",
      },
      { status: 409 }
    );
  }
  let response: Response;
  if (parsed.data.accept) {
    const { access, oauth_query: query, scope } = parsed.data;
    const params = new URLSearchParams(query);
    const clientId = params.get("client_id");
    const redirectUri = params.get("redirect_uri");
    if (
      clientId === null ||
      redirectUri === null ||
      serverEnv.BETTER_AUTH_SECRET === undefined ||
      !(await verifyOAuthQueryParams(query, serverEnv.BETTER_AUTH_SECRET))
    ) {
      return Response.json(
        {
          message: "This connection request expired. Start again from the app.",
        },
        { status: 400 }
      );
    }
    const scopes = parseScopes(scope ?? params.get("scope"));
    if (resolveMcpScope(scopes) === null) {
      return missingMcpScope();
    }
    if (access.mailboxes.kind === "selected") {
      const allowed = await listMailboxes(session.user.id);
      const allowedIds = new Set(allowed.map(({ id }) => id));
      if (!access.mailboxes.ids.every((id) => allowedIds.has(id))) {
        return Response.json(
          { message: "Your mailboxes changed. Reopen the connection request." },
          { status: 409 }
        );
      }
    }
    try {
      response = await db.transaction(async (transaction) => {
        await transaction
          .select({ id: oauthClient.id })
          .from(oauthClient)
          .where(eq(oauthClient.clientId, clientId))
          .for("no key update");
        const connection = and(
          eq(oauthConsent.clientId, clientId),
          eq(oauthConsent.userId, session.user.id)
        );
        const permissions = sql`${JSON.stringify(access)}::text::jsonb`;
        const previous = await transaction
          .select({
            referenceId: oauthConsent.referenceId,
            sameAccess: sql<
              boolean | null
            >`${oauthConsent.mcpAccess} @> ${permissions} and ${oauthConsent.mcpAccess} <@ ${permissions}`,
            scopes: oauthConsent.scopes,
          })
          .from(oauthConsent)
          .where(connection)
          .for("update");
        const [current] = previous;
        const savedScopes = new Set(current?.scopes.filter(Boolean));
        const unchanged =
          previous.length === 1 &&
          current.sameAccess === true &&
          scopes.length === savedScopes.size &&
          scopes.every((value) => savedScopes.has(value));
        if (current !== undefined && !unchanged) {
          await revokeMcpGrant(transaction, clientId, session.user.id);
        }
        const referenceId = unchanged
          ? (current.referenceId ?? undefined)
          : crypto.randomUUID();
        const approval = await createMcpAuth({
          database: transaction,
          referenceId,
        }).handler(request);
        if (!approval.ok) {
          throw new RejectedMcpConsentError(approval);
        }
        const { url } = consentResponseSchema.parse(
          await approval.clone().json()
        );
        const destination = new URL(url, mcpAuthBaseUrl());
        const callback = new URL(redirectUri);
        if (
          callback.protocol !== destination.protocol ||
          callback.host !== destination.host ||
          callback.pathname !== destination.pathname ||
          !destination.searchParams.has("code") ||
          destination.searchParams.has("error")
        ) {
          throw new RejectedMcpConsentError(approval);
        }
        const [consent] = await transaction
          .update(oauthConsent)
          .set({ mcpAccess: access })
          .where(connection)
          .returning({ id: oauthConsent.id });
        if (consent === undefined) {
          throw new Error("MCP consent was not saved.");
        }
        return approval;
      });
    } catch (error) {
      if (!(error instanceof RejectedMcpConsentError)) {
        throw error;
      }
      ({ response } = error);
    }
  } else {
    response = await mcpAuth.handler(request);
  }
  if (!response.ok) {
    return response;
  }
  const { url } = consentResponseSchema.parse(await response.json());
  return Response.json(
    { url: toPageUrl(url) },
    { headers: { "cache-control": "no-store" } }
  );
};

const removeExpiredTokens = async () => {
  const cutoff = new Date(Date.now() - EXPIRED_TOKEN_MS);
  await db
    .delete(oauthAccessToken)
    .where(
      inArray(
        oauthAccessToken.id,
        db
          .select({ id: oauthAccessToken.id })
          .from(oauthAccessToken)
          .where(lt(oauthAccessToken.expiresAt, cutoff))
          .limit(50)
      )
    );
  await db
    .delete(oauthRefreshToken)
    .where(
      inArray(
        oauthRefreshToken.id,
        db
          .select({ id: oauthRefreshToken.id })
          .from(oauthRefreshToken)
          .where(lt(oauthRefreshToken.expiresAt, cutoff))
          .limit(50)
      )
    );
};

/** Registration is open, so clients nobody ever approved are removed. */
const removeAbandonedClients = async () => {
  const cutoff = new Date(Date.now() - ABANDONED_CLIENT_MS);
  const abandoned = db
    .select({ id: oauthClient.id })
    .from(oauthClient)
    .where(
      and(
        lt(oauthClient.createdAt, cutoff),
        or(isNull(oauthClient.updatedAt), lt(oauthClient.updatedAt, cutoff)),
        notExists(
          db
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .where(eq(oauthConsent.clientId, oauthClient.clientId))
        )
      )
    )
    .limit(50);
  await db.delete(oauthClient).where(inArray(oauthClient.id, abandoned));
};

/** Bounded upkeep that never fails the request it runs after. */
const removeUnusedRecords = async (records: "clients" | "tokens") => {
  try {
    await (records === "clients"
      ? removeAbandonedClients()
      : removeExpiredTokens());
  } catch (error) {
    reportError(error, { boundary: "mcp-oauth-upkeep" });
  }
};

const handleMcpTokenRequest = async (request: Request) =>
  await db.transaction(async (tx) => {
    // The provider also returns 200 for unknown tokens. Observe the actual
    // refresh-token change instead of inferring revocation from the response.
    let consents: { id: string }[] = [];
    let before: { id: string; revoked: Date | null } | undefined;
    const auth = createMcpAuth({
      database: tx,
      hash: async (token, type) => {
        const hash = await hashMcpToken(token);
        if (type === "refresh_token") {
          // Serialize with registration after its callback challenge, using
          // the same consent-first lock order as disconnect.
          consents = await tx
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .innerJoin(
              oauthRefreshToken,
              and(
                eq(oauthConsent.userId, oauthRefreshToken.userId),
                eq(oauthConsent.clientId, oauthRefreshToken.clientId)
              )
            )
            .where(
              and(
                eq(oauthRefreshToken.token, hash),
                sql`${oauthRefreshToken.referenceId} is not distinct from ${oauthConsent.referenceId}`
              )
            )
            .for("update", { of: oauthConsent });
          [before] = await tx
            .select({
              id: oauthRefreshToken.id,
              revoked: oauthRefreshToken.revoked,
            })
            .from(oauthRefreshToken)
            .where(eq(oauthRefreshToken.token, hash))
            .for("update");
        }
        return hash;
      },
    });
    const response = await auth.handler(request);
    if (before === undefined) {
      return response;
    }
    const [after] = await tx
      .select({
        revoked: oauthRefreshToken.revoked,
        rotatedAt: oauthRefreshToken.rotatedAt,
      })
      .from(oauthRefreshToken)
      .where(eq(oauthRefreshToken.id, before.id));
    if (
      after === undefined ||
      (before.revoked === null &&
        after.revoked !== null &&
        after.rotatedAt === null)
    ) {
      await tx.delete(mcpEventSubscription).where(
        inArray(
          mcpEventSubscription.consentId,
          consents.map(({ id }) => id)
        )
      );
    }
    return response;
  });

const handleClientRequest = async (request: Request) => {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  const clientRequest = new Request(request, { headers });
  const response = /\/(?:revoke|token)\/*$/u.test(url.pathname)
    ? await handleMcpTokenRequest(clientRequest)
    : await createMcpAuth().handler(clientRequest);
  if (url.pathname.endsWith("/register") && response.ok) {
    await removeUnusedRecords("clients");
  } else if (url.pathname.endsWith("/token") && response.ok) {
    await removeUnusedRecords("tokens");
  }
  return withCors(response);
};

/** Serves the OAuth paths, or returns null when the path is not one of them. */
export const handleMcpOAuthRequest = async (
  request: Request,
  listMailboxes?: ListMcpConsentMailboxes
): Promise<Response | null> => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return new Response("Not Found", { status: 404 });
  }
  const pathname = new URL(request.url).pathname.replace(/\/+$/u, "");
  const isRead = request.method === "GET" || request.method === "HEAD";

  if (
    request.method === "OPTIONS" &&
    (CLIENT_ENDPOINTS.has(pathname) ||
      pathname.startsWith("/.well-known/oauth-"))
  ) {
    return withCors(new Response(null, { status: 204 }));
  }
  if (
    isRead &&
    (pathname === PROTECTED_RESOURCE_METADATA_PATH ||
      pathname ===
        `${PROTECTED_RESOURCE_METADATA_PATH}${new URL(mcpResourceUrl()).pathname}`)
  ) {
    return metadataResponse(request, {
      authorization_servers: [`${mcpAuthBaseUrl()}${AUTH_BASE_PATH}`],
      bearer_methods_supported: ["header"],
      resource: mcpResourceUrl(),
      resource_name: "quieter",
      scopes_supported: SCOPES,
    });
  }
  if (
    isRead &&
    (pathname === AUTHORIZATION_SERVER_METADATA_PATH ||
      pathname === "/.well-known/oauth-authorization-server")
  ) {
    return withCors(
      await createMcpAuth().handler(
        new Request(
          `${mcpAuthBaseUrl()}${AUTHORIZATION_SERVER_METADATA_PATH}`,
          { method: request.method }
        )
      )
    );
  }
  if (request.method === "GET" && pathname === `${OAUTH_BASE_PATH}/authorize`) {
    return await handleAuthorize(request);
  }
  if (
    (request.method === "GET" &&
      pathname === `${OAUTH_BASE_PATH}/connections`) ||
    (request.method === "POST" &&
      (pathname === `${OAUTH_BASE_PATH}/disconnect` ||
        pathname === `${OAUTH_BASE_PATH}/permissions`))
  ) {
    return await createMcpAuth({ listMailboxes }).handler(request);
  }
  if (request.method === "POST" && CLIENT_ENDPOINTS.has(pathname)) {
    return await handleClientRequest(request);
  }
  if (
    pathname.startsWith("/.well-known/") ||
    pathname === OAUTH_BASE_PATH ||
    pathname.startsWith(`${OAUTH_BASE_PATH}/`)
  ) {
    return Response.json({ error: "Not found." }, { status: 404 });
  }
  return null;
};

/**
 * Resumes an authorization request after sign-in. Returns null when the person
 * still has to sign in, including when the client asked for a fresh sign-in.
 */
export const resumeMcpAuthorization = async (
  request: string,
  session: { createdAt: Date } | null
) => {
  const query = decodeAuthorizationRequest(request);
  if (
    serverEnv.QUIETER_SELF_HOSTED === true ||
    session === null ||
    serverEnv.BETTER_AUTH_SECRET === undefined ||
    !(await verifyOAuthQueryParams(query, serverEnv.BETTER_AUTH_SECRET))
  ) {
    return null;
  }
  const params = new URLSearchParams(query);
  const issuedAt = Number(params.get("ba_iat"));
  const isFresh =
    Number.isFinite(issuedAt) &&
    issuedAt > 0 &&
    new Date(session.createdAt).getTime() >= issuedAt;
  const prompts = params.get("prompt")?.split(" ") ?? [];
  const requiresFreshSession =
    prompts.includes("login") || params.has("max_age");
  if (requiresFreshSession && !isFresh) {
    return null;
  }
  const resumed = new URLSearchParams(
    [...params].filter(
      ([name]) =>
        !["exp", "max_age", "prompt", "sig"].includes(name) &&
        !name.startsWith("ba_")
    )
  );
  return `${OAUTH_BASE_PATH}/authorize?${resumed}`;
};

/** Describes a signed authorization request for the consent page. */
export const getMcpConsentRequest = async (
  request: string,
  userId: string,
  listMailboxes: ListMcpConsentMailboxes
) => {
  const query = decodeAuthorizationRequest(request);
  if (
    serverEnv.QUIETER_SELF_HOSTED === true ||
    serverEnv.BETTER_AUTH_SECRET === undefined ||
    !(await verifyOAuthQueryParams(query, serverEnv.BETTER_AUTH_SECRET))
  ) {
    return null;
  }
  const params = new URLSearchParams(query);
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const scopes = parseScopes(params.get("scope"));
  const scope = resolveMcpScope(scopes);
  if (clientId === null || redirectUri === null || scope === null) {
    return null;
  }
  const [client] = await db
    .select({ access: oauthConsent.mcpAccess, name: oauthClient.name })
    .from(oauthClient)
    .leftJoin(
      oauthConsent,
      and(
        eq(oauthConsent.clientId, oauthClient.clientId),
        eq(oauthConsent.userId, userId)
      )
    )
    .where(
      and(
        eq(oauthClient.clientId, clientId),
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false))
      )
    )
    .orderBy(desc(oauthConsent.updatedAt))
    .limit(1);
  if (client === undefined) {
    return null;
  }
  const grant =
    mcpAccessSchema.nullable().parse(client.access) ?? fullMcpAccess;
  const mailboxes = await listMailboxes(userId);
  const redirect = new URL(redirectUri);
  return {
    access: grant,
    clientName: client.name?.trim().slice(0, 80) || "An app",
    destination:
      redirect.protocol === "https:" ? redirect.host : "an app on this device",
    mailOnly: scope === MCP_MAIL_SCOPE,
    mailboxes,
    query,
    staysConnected: scopes.includes(MCP_OFFLINE_SCOPE),
  };
};

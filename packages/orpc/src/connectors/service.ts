import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  connectorCredential,
  connectorOAuthState,
  mailboxAgentRevision,
  mailboxPersonalAgentSetting,
  verification,
} from "@quieter/database/schema";
import { requireServerEnv } from "@quieter/env/server";
import { and, eq, gt, like, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { assertAgentMailboxAccess } from "../mail-agent/access";
import { pausePersonalAgentConnections } from "../mail-agent/authority";
import {
  CONNECTOR_PROVIDERS,
  connectorDisplayNames,
  connectorProviderSchema,
} from "./contracts";
import type { ConnectorProvider } from "./contracts";
import {
  ConnectorTokenError,
  getConnectorOAuthClient,
  getOAuthConnectorIdentity,
  isConnectorOAuthConfigured,
  oauthProviders,
  requestConnectorToken,
} from "./oauth-provider";
import {
  assertStagingConnectorAccount,
  encryptConnectorSecret,
  getConnectorConnectionForUser,
  getLinearIdentityFromAccessToken,
  hasRequiredConnectorScopes,
  normalizeOAuthScope,
} from "./runtime";

export {
  hasConnectedConnector,
  LINEAR_CONNECTOR_PROVIDER,
  LINEAR_SCOPES,
} from "./runtime";
export {
  CONNECTOR_PROVIDERS,
  connectorProviderSchema,
  GOOGLE_CALENDAR_CONNECTOR_PROVIDER,
} from "./contracts";

export type ConnectorConnectionStatus =
  | "connected"
  | "needs_reconnect"
  | "not_connected";

export type ConnectorListItem = {
  accountEmail?: string | null;
  accounts: {
    accountEmail?: string | null;
    displayName?: string | null;
    id: string;
    providerAccountId: string;
    providerWorkspaceId?: string | null;
    providerWorkspaceName?: string | null;
    status: ConnectorConnectionStatus;
  }[];
  connectedAt?: Date;
  description: string;
  displayName: string;
  isConfigured: boolean;
  provider: ConnectorProvider;
  status: ConnectorConnectionStatus;
  supportsChatTools: boolean;
};

const normalizeReturnTo = (returnTo: string | undefined) => {
  const normalized = returnTo?.trim();
  if (
    normalized === undefined ||
    !normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    // oxlint-disable-next-line eslint/no-control-regex -- Reject controls before URL normalization can discard them.
    /[\\\u0000-\u001F\u007F]/u.test(returnTo ?? "")
  ) {
    return "/settings";
  }
  const origin = "https://quieter.invalid";
  const returnUrl = new URL(normalized, origin);
  if (returnUrl.origin !== origin || returnUrl.pathname.startsWith("//")) {
    return "/settings";
  }
  if (
    returnUrl.searchParams.has("connector") ||
    returnUrl.searchParams.has("connectorRetry")
  ) {
    returnUrl.searchParams.delete("connector");
    returnUrl.searchParams.delete("connectorRetry");
  }
  return `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`;
};

const assertConnectorConfigured = (provider: ConnectorProvider) => {
  if (!isConnectorOAuthConfigured(provider)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `${connectorDisplayNames[provider]} connection is not configured for this environment.`,
    });
  }
};

export const listConnectors = async (
  userId: string,
  database: DatabaseExecutor = db
): Promise<{ connectors: ConnectorListItem[] }> => {
  const credentials = await database
    .select({
      accountEmail: connectorCredential.accountEmail,
      createdAt: connectorCredential.createdAt,
      displayName: connectorCredential.displayName,
      id: connectorCredential.id,
      provider: connectorCredential.provider,
      providerAccountId: connectorCredential.providerAccountId,
      providerWorkspaceId: connectorCredential.providerWorkspaceId,
      providerWorkspaceName: connectorCredential.providerWorkspaceName,
      scopes: connectorCredential.scopes,
      status: connectorCredential.status,
    })
    .from(connectorCredential)
    .where(eq(connectorCredential.userId, userId));
  return {
    connectors: CONNECTOR_PROVIDERS.map((provider) => {
      const accounts = credentials
        .filter((row) => row.provider === provider)
        .map((row) => ({
          accountEmail: row.accountEmail,
          displayName: row.displayName,
          id: row.id,
          providerAccountId: row.providerAccountId,
          providerWorkspaceId: row.providerWorkspaceId,
          providerWorkspaceName: row.providerWorkspaceName,
          status:
            row.status === "connected" &&
            hasRequiredConnectorScopes(provider, row.scopes)
              ? ("connected" as const)
              : ("needs_reconnect" as const),
        }));
      const credential = credentials.find((row) => row.provider === provider);
      let status: ConnectorConnectionStatus = "not_connected";
      if (accounts.length > 0) {
        status = accounts.some((account) => account.status === "connected")
          ? "connected"
          : "needs_reconnect";
      }
      return {
        accountEmail: credential?.accountEmail,
        accounts,
        connectedAt: credential?.createdAt,
        description: oauthProviders[provider].description,
        displayName: connectorDisplayNames[provider],
        isConfigured: isConnectorOAuthConfigured(provider),
        provider,
        status,
        supportsChatTools: true,
      };
    }),
  };
};

export const startConnectorOAuth = async (input: {
  connectionId?: string;
  desktopSetup?: true;
  headers: Headers;
  provider: ConnectorProvider;
  returnTo?: string;
  userId: string;
}) => {
  assertConnectorConfigured(input.provider);
  const { auth } = await import("@quieter/auth");
  const session = await auth.api.getSession({ headers: input.headers });
  if (session?.user.id !== input.userId || session.session === undefined) {
    throw new ORPCError("UNAUTHORIZED");
  }
  if (input.connectionId !== undefined) {
    await getConnectorConnectionForUser(input);
  }
  await db
    .delete(connectorOAuthState)
    .where(lt(connectorOAuthState.expiresAt, new Date()));
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const now = new Date();
  const returnTo = normalizeReturnTo(input.returnTo);
  await db.insert(connectorOAuthState).values({
    codeVerifier,
    connectionId: input.connectionId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    id: createHash("sha256").update(state).digest("hex"),
    provider: input.provider,
    returnTo:
      input.desktopSetup || !returnTo.startsWith("/desktop/setup?")
        ? returnTo
        : "/settings",
    sessionHash: createHash("sha256").update(session.session.id).digest("hex"),
    userId: input.userId,
  });
  const config = getConnectorOAuthClient(input.provider);
  const definition = oauthProviders[input.provider];
  const authorizationUrl = new URL(definition.authorizationUrl);
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set(
    "redirect_uri",
    `${requireServerEnv("BETTER_AUTH_URL").replace(/\/+$/u, "")}/api/connectors/callback`
  );
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("state", state);
  if (definition.pkce) {
    authorizationUrl.searchParams.set(
      "code_challenge",
      createHash("sha256").update(codeVerifier).digest("base64url")
    );
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
  }
  if (definition.scopes.length > 0) {
    authorizationUrl.searchParams.set(
      "scope",
      input.provider.startsWith("microsoft_")
        ? [...definition.scopes, "offline_access"].join(" ")
        : definition.scopes.join(",")
    );
  }
  if (input.provider === "linear") {
    authorizationUrl.searchParams.set("actor", "user");
    authorizationUrl.searchParams.set("prompt", "consent");
  }
  if (input.provider === "notion") {
    authorizationUrl.searchParams.set("owner", "user");
  }
  if (input.provider.startsWith("microsoft_")) {
    authorizationUrl.searchParams.set("prompt", "select_account");
    authorizationUrl.searchParams.set("response_mode", "query");
  }
  return { authorizationUrl: authorizationUrl.toString() };
};

export const claimConnectorOAuthCallback = async (input: {
  headers: Headers;
  state: string;
}) => {
  const { auth } = await import("@quieter/auth");
  const session = await auth.api.getSession({
    headers: input.headers,
    query: { disableCookieCache: true },
  });
  if (!session?.user || session.session === undefined) {
    return null;
  }
  const sessionHash = createHash("sha256")
    .update(session.session.id)
    .digest("hex");
  const [attempt] = await db
    .delete(connectorOAuthState)
    .where(
      and(
        eq(
          connectorOAuthState.id,
          createHash("sha256").update(input.state).digest("hex")
        ),
        eq(connectorOAuthState.userId, session.user.id),
        eq(connectorOAuthState.sessionHash, sessionHash)
      )
    )
    .returning();
  const provider = connectorProviderSchema.safeParse(attempt?.provider);
  return attempt === undefined || !provider.success
    ? null
    : {
        ...attempt,
        provider: provider.data,
        returnTo: normalizeReturnTo(attempt.returnTo),
        sessionHash,
      };
};

type ConnectorOAuthAttempt = NonNullable<
  Awaited<ReturnType<typeof claimConnectorOAuthCallback>>
>;

const RETRY_PREFIX = "quieter-connector-retry:";
const connectorOAuthRetryTarget = z.strictObject({
  connectionId: z.string().min(1).nullable(),
  provider: connectorProviderSchema,
  returnTo: z.string(),
});

export const createConnectorOAuthRetry = async (
  attempt: ConnectorOAuthAttempt
) => {
  const path = new URL(attempt.returnTo, "https://quieter.invalid").pathname;
  if (path !== "/" && path !== "/settings") {
    return null;
  }
  const ticket = randomBytes(32).toString("base64url");
  const now = new Date();
  const id = RETRY_PREFIX + createHash("sha256").update(ticket).digest("hex");
  await db
    .delete(verification)
    .where(
      and(
        like(verification.id, `${RETRY_PREFIX}%`),
        lt(verification.expiresAt, now)
      )
    );
  await db.insert(verification).values({
    createdAt: now,
    expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    id,
    identifier: `${RETRY_PREFIX}${attempt.userId}:${attempt.sessionHash}`,
    updatedAt: now,
    value: JSON.stringify({
      connectionId: attempt.connectionId,
      provider: attempt.provider,
      returnTo: attempt.returnTo,
    } satisfies z.infer<typeof connectorOAuthRetryTarget>),
  });
  return ticket;
};

export const retryConnectorOAuth = async (input: {
  headers: Headers;
  ticket: string;
  userId: string;
}) => {
  const { auth } = await import("@quieter/auth");
  const session = await auth.api.getSession({
    headers: input.headers,
    query: { disableCookieCache: true },
  });
  if (session?.user.id !== input.userId || session.session === undefined) {
    throw new ORPCError("UNAUTHORIZED");
  }
  const sessionHash = createHash("sha256")
    .update(session.session.id)
    .digest("hex");
  const [record] = await db
    .delete(verification)
    .where(
      and(
        eq(
          verification.id,
          RETRY_PREFIX + createHash("sha256").update(input.ticket).digest("hex")
        ),
        eq(
          verification.identifier,
          `${RETRY_PREFIX}${input.userId}:${sessionHash}`
        ),
        gt(verification.expiresAt, new Date())
      )
    )
    .returning({ value: verification.value });
  if (record === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This setup retry expired. Start account setup again.",
    });
  }
  const target = connectorOAuthRetryTarget.parse(JSON.parse(record.value));
  return await startConnectorOAuth({
    ...target,
    connectionId: target.connectionId ?? undefined,
    headers: input.headers,
    userId: input.userId,
  });
};

export const completeConnectorOAuth = async (input: {
  attempt: ConnectorOAuthAttempt;
  code: string;
}) => {
  const oauthState = input.attempt;
  if (oauthState.expiresAt <= new Date()) {
    throw new ORPCError("BAD_REQUEST", {
      data: "expired",
      message: "This connector request is invalid or expired.",
    });
  }
  const { provider } = oauthState;
  const { token, body } = await requestConnectorToken(provider, {
    code: input.code,
    codeVerifier: oauthState.codeVerifier,
  }).catch((error: unknown) => {
    if (error instanceof ConnectorTokenError && error.permanent) {
      throw new ORPCError("BAD_REQUEST", {
        data: "expired",
        message: "This account authorization is invalid or expired.",
      });
    }
    throw error;
  });
  const scopes =
    token.scope === undefined &&
    provider !== "linear" &&
    !provider.startsWith("microsoft_")
      ? oauthProviders[provider].scopes.join(" ")
      : normalizeOAuthScope(token.scope ?? "");
  if (
    !hasRequiredConnectorScopes(provider, scopes) ||
    ((provider === "linear" || provider.startsWith("microsoft_")) &&
      (!token.refresh_token || token.expires_in === undefined))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      data: "missing_permission",
      message: `Reconnect ${connectorDisplayNames[provider]} and grant the requested access.`,
    });
  }
  const identity =
    provider === "linear"
      ? await getLinearIdentityFromAccessToken(token.access_token)
      : await getOAuthConnectorIdentity(provider, token.access_token, body);
  const providerAccountId =
    provider === "linear"
      ? `${identity.providerWorkspaceId}:${identity.providerAccountId}`
      : identity.providerAccountId;
  assertStagingConnectorAccount(provider, providerAccountId);
  const now = new Date();
  const values = {
    accessTokenExpiresAt:
      token.expires_in === undefined
        ? null
        : new Date(now.getTime() + token.expires_in * 1000),
    accountEmail: identity.accountEmail,
    displayName: identity.displayName,
    encryptedAccessToken: encryptConnectorSecret(token.access_token),
    encryptedRefreshToken:
      token.refresh_token === undefined
        ? null
        : encryptConnectorSecret(token.refresh_token),
    metadata: {},
    providerWorkspaceId: identity.providerWorkspaceId,
    providerWorkspaceName: identity.providerWorkspaceName,
    scopes,
    status: "connected" as const,
    updatedAt: now,
  };
  let result: "connected" | "refreshed" = "connected";
  if (oauthState.connectionId === null) {
    const id = randomUUID();
    const [saved] = await db
      .insert(connectorCredential)
      .values({
        ...values,
        createdAt: now,
        id,
        provider,
        providerAccountId,
        userId: oauthState.userId,
      })
      .onConflictDoUpdate({
        set: values,
        target: [
          connectorCredential.userId,
          connectorCredential.provider,
          connectorCredential.providerAccountId,
        ],
      })
      .returning({
        refreshed: sql<boolean>`${connectorCredential.id} <> ${id}`,
      });
    if (saved?.refreshed) {
      result = "refreshed";
    }
  } else {
    const [updated] = await db
      .update(connectorCredential)
      .set(values)
      .where(
        and(
          eq(connectorCredential.userId, oauthState.userId),
          eq(connectorCredential.provider, provider),
          eq(connectorCredential.providerAccountId, providerAccountId),
          eq(connectorCredential.id, oauthState.connectionId)
        )
      )
      .returning({ id: connectorCredential.id });
    if (updated === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        data: "wrong_account",
        message: "Choose the same account when reconnecting.",
      });
    }
    result = "refreshed";
  }
  return { provider, result, returnTo: normalizeReturnTo(oauthState.returnTo) };
};

export const readConnectorAccountAccess = async (input: {
  connectionId: string;
  provider: ConnectorProvider;
  signal?: AbortSignal;
  userId: string;
}) => {
  const [credential] = await db
    .select({ scopes: connectorCredential.scopes })
    .from(connectorCredential)
    .where(
      and(
        eq(connectorCredential.id, input.connectionId),
        eq(connectorCredential.provider, input.provider),
        eq(connectorCredential.userId, input.userId)
      )
    )
    .limit(1);
  if (credential === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "Connected account not found.",
    });
  }
  const scopes = [
    ...new Set(
      credential.scopes.split(/[\s,]+/u).filter((scope) => scope !== "")
    ),
  ];
  if (input.provider === "clickup") {
    const { listClickUpWorkspacesForUser } = await import("./clickup");
    return { scopes, workspaces: await listClickUpWorkspacesForUser(input) };
  }
  return { scopes, workspaces: null };
};

export const listConnectorActionDependencies = async (input: {
  connectionId: string;
  provider: ConnectorProvider;
  userId: string;
}) => {
  await getConnectorConnectionForUser(input);
  const revisions = await db
    .select({
      mailboxId: mailboxPersonalAgentSetting.mailboxId,
      specification: mailboxAgentRevision.specification,
    })
    .from(mailboxPersonalAgentSetting)
    .innerJoin(
      mailboxAgentRevision,
      and(
        eq(
          mailboxAgentRevision.mailboxId,
          mailboxPersonalAgentSetting.mailboxId
        ),
        eq(mailboxAgentRevision.createdByUserId, input.userId),
        or(
          eq(
            mailboxAgentRevision.id,
            mailboxPersonalAgentSetting.activeRevisionId
          ),
          eq(
            mailboxAgentRevision.id,
            mailboxPersonalAgentSetting.draftRevisionId
          )
        )
      )
    )
    .where(eq(mailboxPersonalAgentSetting.userId, input.userId));
  const mailboxIds = new Set<string>();
  for (const revision of revisions) {
    const specification = actionSpecificationSchema.safeParse(
      revision.specification
    );
    if (
      specification.success &&
      specification.data.connectors.some(
        ({ connectionId }) => connectionId === input.connectionId
      )
    ) {
      mailboxIds.add(revision.mailboxId);
    }
  }
  const mailboxes = await Promise.all(
    [...mailboxIds].map(async (mailboxId) => {
      try {
        const { emailAddress } = await assertAgentMailboxAccess({
          mailboxId,
          userId: input.userId,
        });
        return { emailAddress, mailboxId };
      } catch (error) {
        if (error instanceof ORPCError && error.code === "NOT_FOUND") {
          return null;
        }
        throw error;
      }
    })
  );
  return mailboxes
    .filter((item) => item !== null)
    .toSorted((left, right) =>
      left.emailAddress.localeCompare(right.emailAddress)
    );
};

export const disconnectConnector = async (input: {
  connectionId?: string;
  provider: ConnectorProvider;
  userId: string;
}) => {
  const deleted = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    const owned = await tx
      .select({ id: connectorCredential.id })
      .from(connectorCredential)
      .where(
        and(
          eq(connectorCredential.userId, input.userId),
          eq(connectorCredential.provider, input.provider),
          input.connectionId === undefined
            ? undefined
            : eq(connectorCredential.id, input.connectionId)
        )
      );
    await pausePersonalAgentConnections(
      {
        connectionIds: owned.map((connection) => connection.id),
        userId: input.userId,
      },
      tx
    );
    return await tx
      .delete(connectorCredential)
      .where(
        and(
          eq(connectorCredential.userId, input.userId),
          eq(connectorCredential.provider, input.provider),
          input.connectionId === undefined
            ? undefined
            : eq(connectorCredential.id, input.connectionId)
        )
      )
      .returning({ id: connectorCredential.id });
  });
  return { disconnected: deleted.length > 0, provider: input.provider };
};

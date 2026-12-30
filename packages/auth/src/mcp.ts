import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  session,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { MCP_API_PATH } from "@quieter/mail/public-api";
import {
  and,
  desc,
  eq,
  exists,
  gt,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { hasDeploymentAccess } from "./deployment-access";
import { fullMcpAccess, mcpAccessSchema } from "./mcp-access";
import type { McpAccess } from "./mcp-access";

export {
  filterMcpMailboxes,
  fullMcpAccess,
  mcpAccessSchema,
  type McpAccess,
} from "./mcp-access";
export const MCP_ACCOUNT_SCOPE = "quieter:account";
export const MCP_MAIL_SCOPE = "quieter:mail";
export const MCP_OFFLINE_SCOPE = "offline_access";
export const MCP_ACCESS_TOKEN_PREFIX = "qat_";

export type McpScope = typeof MCP_ACCOUNT_SCOPE | typeof MCP_MAIL_SCOPE;

export const resolveMcpScope = (scopes: string[]): McpScope | null => {
  if (scopes.includes(MCP_ACCOUNT_SCOPE)) {
    return MCP_ACCOUNT_SCOPE;
  }
  return scopes.includes(MCP_MAIL_SCOPE) ? MCP_MAIL_SCOPE : null;
};

export const mcpAccountSchema = z.object({
  access: mcpAccessSchema,
  clientId: z.string(),
  consentId: z.string(),
  email: z.string(),
  expiresAt: z.date(),
  id: z.string(),
  name: z.string(),
  offlineAccess: z.boolean(),
  scope: z.enum([MCP_ACCOUNT_SCOPE, MCP_MAIL_SCOPE]),
  tokenId: z.string(),
});

export type McpAccount = z.infer<typeof mcpAccountSchema>;

// The OAuth scope remains the default for grants created before the user chose an access level.
export const isMailOnlyConnection = ({
  access,
  scope,
}: Pick<McpAccount, "access" | "scope">) => {
  if (access.level === undefined) {
    return scope === MCP_MAIL_SCOPE;
  }
  return access.level === "mail";
};

export type McpConnection = {
  access: McpAccess;
  consentId: string;
  updatedAt: Date;
  mailOnly: boolean;
  clientId: string;
  connectedAt: Date;
  name: string;
};

const MCP_ACCESS_TOKEN_PATTERN = new RegExp(
  `^Bearer +${MCP_ACCESS_TOKEN_PREFIX}(?<token>[A-Za-z]{32})$`,
  "iu"
);

export const mcpAuthBaseUrl = () =>
  new URL(serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000").origin;

/** The one protected resource that MCP access tokens are issued for. */
export const mcpResourceUrl = () => `${mcpAuthBaseUrl()}${MCP_API_PATH}`;

export const mcpResourceMetadataUrl = () =>
  `${mcpAuthBaseUrl()}/.well-known/oauth-protected-resource${MCP_API_PATH}`;

export const hashMcpToken = async (token: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );
  return Buffer.from(digest).toString("base64url");
};

/**
 * Resolves the account behind an MCP access token. Reads the token, client,
 * session, and user on every call, so revocation takes effect immediately.
 */
export const getMcpAccount = async (
  request: Request
): Promise<McpAccount | null> => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return null;
  }
  const token = MCP_ACCESS_TOKEN_PATTERN.exec(
    request.headers.get("authorization") ?? ""
  )?.groups?.token;
  if (token === undefined) {
    return null;
  }

  const now = new Date();
  const [grant] = await db
    .select({
      access: oauthConsent.mcpAccess,
      clientId: oauthAccessToken.clientId,
      consentId: oauthConsent.id,
      consentScopes: oauthConsent.scopes,
      email: user.email,
      expiresAt:
        sql`least(${oauthAccessToken.expiresAt}, ${session.expiresAt})`.mapWith(
          oauthAccessToken.expiresAt
        ),
      id: user.id,
      name: user.name,
      resources: oauthAccessToken.resources,
      scopes: oauthAccessToken.scopes,
      tokenId: oauthAccessToken.id,
    })
    .from(oauthAccessToken)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .innerJoin(user, eq(user.id, oauthAccessToken.userId))
    // Disconnecting removes consent, which also ends a grant that an in-flight
    // code exchange or refresh re-creates afterwards.
    .innerJoin(
      oauthConsent,
      and(
        eq(oauthConsent.clientId, oauthAccessToken.clientId),
        eq(oauthConsent.userId, oauthAccessToken.userId),
        or(
          and(
            isNull(oauthConsent.referenceId),
            isNull(oauthAccessToken.referenceId)
          ),
          eq(oauthConsent.referenceId, oauthAccessToken.referenceId)
        )
      )
    )
    .leftJoin(session, eq(session.id, oauthAccessToken.sessionId))
    .where(
      and(
        eq(oauthAccessToken.token, await hashMcpToken(token)),
        gt(oauthAccessToken.expiresAt, now),
        isNull(oauthAccessToken.revoked),
        // Sender-constrained tokens are never valid as plain bearer tokens.
        isNull(oauthAccessToken.confirmation),
        or(isNull(oauthAccessToken.sessionId), gt(session.expiresAt, now)),
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false)),
        isNotNull(user.termsAcceptedAt),
        isNotNull(user.onboardingCompletedAt)
      )
    )
    .orderBy(desc(oauthConsent.updatedAt))
    .limit(1);

  if (
    grant?.resources?.length !== 1 ||
    grant.resources[0] !== mcpResourceUrl() ||
    !(await hasDeploymentAccess(grant.id))
  ) {
    return null;
  }

  const scope = resolveMcpScope(
    grant.scopes.filter((tokenScope) =>
      grant.consentScopes.includes(tokenScope)
    )
  );
  if (scope === null) {
    return null;
  }

  return {
    access: mcpAccessSchema.nullable().parse(grant.access) ?? fullMcpAccess,
    clientId: grant.clientId,
    consentId: grant.consentId,
    email: grant.email,
    expiresAt: grant.expiresAt,
    id: grant.id,
    name: grant.name,
    offlineAccess:
      grant.scopes.includes(MCP_OFFLINE_SCOPE) &&
      grant.consentScopes.includes(MCP_OFFLINE_SCOPE),
    scope,
    tokenId: grant.tokenId,
  };
};

export const getMcpEventGrant = async (consentId: string) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return null;
  }
  const latest = alias(oauthConsent, "latest");
  const [grant] = await db
    .select({
      access: oauthConsent.mcpAccess,
      id: user.id,
      scopes: oauthConsent.scopes,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthConsent.clientId, oauthClient.clientId))
    .innerJoin(user, eq(oauthConsent.userId, user.id))
    .where(
      and(
        eq(oauthConsent.id, consentId),
        exists(
          db
            .select({ id: oauthRefreshToken.id })
            .from(oauthRefreshToken)
            .where(
              and(
                eq(oauthRefreshToken.clientId, oauthConsent.clientId),
                eq(oauthRefreshToken.userId, oauthConsent.userId),
                sql`${oauthRefreshToken.referenceId} is not distinct from ${oauthConsent.referenceId}`,
                isNull(oauthRefreshToken.revoked),
                gt(oauthRefreshToken.expiresAt, new Date()),
                sql`${oauthRefreshToken.scopes} ? ${MCP_OFFLINE_SCOPE}`,
                sql`${oauthRefreshToken.scopes} ?| array[${MCP_MAIL_SCOPE},${MCP_ACCOUNT_SCOPE}]`,
                sql`${oauthRefreshToken.resources} ? ${mcpResourceUrl()}`
              )
            )
        ),
        eq(
          oauthConsent.id,
          db
            .select({ id: latest.id })
            .from(latest)
            .where(
              and(
                eq(latest.clientId, oauthConsent.clientId),
                eq(latest.userId, oauthConsent.userId)
              )
            )
            .orderBy(desc(latest.updatedAt))
            .limit(1)
        ),
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false)),
        isNotNull(user.termsAcceptedAt),
        isNotNull(user.onboardingCompletedAt)
      )
    );
  if (
    !grant?.scopes.includes(MCP_OFFLINE_SCOPE) ||
    !resolveMcpScope(grant.scopes) ||
    !(await hasDeploymentAccess(grant.id))
  ) {
    return null;
  }
  return {
    access: mcpAccessSchema.nullable().parse(grant.access) ?? fullMcpAccess,
    id: grant.id,
  };
};

export const listMcpConnections = async (
  userId: string
): Promise<McpConnection[]> => {
  const connections = await db
    .select({
      access: oauthConsent.mcpAccess,
      clientId: oauthConsent.clientId,
      connectedAt: oauthConsent.createdAt,
      consentId: oauthConsent.id,
      name: oauthClient.name,
      scopes: oauthConsent.scopes,
      updatedAt: oauthConsent.updatedAt,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt));

  return connections.map(({ scopes, access, ...connection }) => ({
    access: mcpAccessSchema.nullable().parse(access) ?? fullMcpAccess,
    mailOnly: resolveMcpScope(scopes) !== MCP_ACCOUNT_SCOPE,
    ...connection,
    name: connection.name?.trim() || "Unnamed app",
  }));
};

export const revokeMcpGrant = async (
  transaction: DatabaseTransaction,
  clientId: string,
  userId: string
) => {
  const [consent] = await transaction
    .delete(oauthConsent)
    .where(
      and(eq(oauthConsent.clientId, clientId), eq(oauthConsent.userId, userId))
    )
    .returning({ clientId: oauthConsent.clientId });
  await transaction
    .delete(oauthRefreshToken)
    .where(
      and(
        eq(oauthRefreshToken.clientId, clientId),
        eq(oauthRefreshToken.userId, userId)
      )
    );
  await transaction
    .delete(oauthAccessToken)
    .where(
      and(
        eq(oauthAccessToken.clientId, clientId),
        eq(oauthAccessToken.userId, userId)
      )
    );
  return consent;
};

export const disconnectMcpClient = async ({
  clientId,
  userId,
}: {
  clientId: string;
  userId: string;
}) => {
  await db.transaction(async (transaction) => {
    await transaction
      .select({ id: oauthClient.id })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId))
      .for("no key update");
    const consent = await revokeMcpGrant(transaction, clientId, userId);
    if (consent !== undefined) {
      await transaction
        .update(oauthClient)
        .set({ updatedAt: new Date() })
        .where(eq(oauthClient.clientId, consent.clientId));
    }
  });
};

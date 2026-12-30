import { ORPCError } from "@orpc/server";
import { db, withRequestDatabaseClient } from "@quieter/database/client";
import type {
  DatabaseClient,
  DatabaseTransaction,
} from "@quieter/database/client";
import { gmailCredential, mailbox } from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { isGmailServiceError } from "@quieter/gmail";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
  decryptGmailCredentialSecret,
  encryptGmailCredentialSecret,
} from "./gmail-credential-crypto";
import { assertTeamActive } from "./gmail-live/team";

export const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist",
] as const;

export const GMAIL_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://mail.google.com/",
  "https://www.googleapis.com/auth/gmail.modify",
  ...CALENDAR_SCOPES,
] as const;

/**
 * The broad Gmail scope grants every Gmail API operation, so the granular
 * gmail.modify scope is requested for clarity but not required back from
 * Google, which may normalize overlapping scopes in its token response.
 */
export const REQUIRED_GMAIL_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://mail.google.com/",
] as const;

const GMAIL_ACCESS_TOKEN_EXPIRY_BUFFER_MS = 60 * 1000;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const permanentGoogleTokenErrors = new Set(["invalid_grant", "invalid_token"]);

export const assertGmailAccessAllowed = async (userId: string) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" &&
    serverEnv.QUIETER_SELF_HOSTED !== true
  ) {
    return;
  }
  if (
    serverEnv.QUIETER_SELF_HOSTED === true &&
    ((serverEnv.QUIETER_SELF_HOST_MANAGED === true &&
      serverEnv.QUIETER_SELF_HOST_BUSINESS !== true) ||
      !serverEnv.GOOGLE_GMAIL_CLIENT_ID ||
      !serverEnv.GOOGLE_GMAIL_CLIENT_SECRET ||
      !serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY ||
      !serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT ||
      serverEnv.GOOGLE_GMAIL_CLIENT_ID === serverEnv.GOOGLE_AUTH_CLIENT_ID ||
      serverEnv.GOOGLE_GMAIL_CLIENT_SECRET ===
        serverEnv.GOOGLE_AUTH_CLIENT_SECRET)
  ) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "Gmail is not configured for this installation.",
    });
  }
  const { hasDeploymentAccess } =
    await import("@quieter/auth/deployment-access");
  if (!(await hasDeploymentAccess(userId))) {
    throw new ORPCError("FORBIDDEN");
  }
};

const googleRefreshResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  scope: z.string().min(1).optional(),
  token_type: z.string().min(1),
});

const googleTokenErrorResponseSchema = z.object({
  error: z.string().optional(),
});

const getGmailOAuthClient = () => ({
  clientId: requireServerEnv("GOOGLE_GMAIL_CLIENT_ID"),
  clientSecret: requireServerEnv("GOOGLE_GMAIL_CLIENT_SECRET"),
});

export const getGmailOAuthConfig = () => {
  const baseUrl = requireServerEnv("BETTER_AUTH_URL").replace(/\/+$/u, "");
  return {
    ...getGmailOAuthClient(),
    redirectUri: `${baseUrl}/api/gmail/callback`,
  };
};

const getGmailCredentialEncryptionKeys = () => ({
  currentKey: serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT,
  legacyKey: requireServerEnv("GMAIL_TOKEN_ENCRYPTION_KEY"),
});

type GmailMailboxOwner = { mailboxId: string; userId: string };
type GmailTokenKind = "access" | "refresh";

// Operators can authorize multiple accounts. Each private grant is bound to
// its exact owner, mailbox and purpose, including during automatic refresh.
const tokenKeys = (owner: GmailMailboxOwner, kind: GmailTokenKind) => ({
  ...getGmailCredentialEncryptionKeys(),
  tokenBinding:
    serverEnv.QUIETER_SELF_HOSTED === true
      ? Buffer.from(
          JSON.stringify(["gmail", owner.userId, owner.mailboxId, kind])
        )
      : undefined,
});

export const encryptGmailToken = (
  value: string,
  owner: GmailMailboxOwner,
  kind: GmailTokenKind
) => encryptGmailCredentialSecret(value, tokenKeys(owner, kind));

const decryptGmailToken = (
  value: string,
  owner: GmailMailboxOwner,
  kind: GmailTokenKind
) => decryptGmailCredentialSecret(value, tokenKeys(owner, kind));

export const encryptSecret = (value: string) =>
  encryptGmailCredentialSecret(value, getGmailCredentialEncryptionKeys());

export const decryptSecret = (value: string) =>
  decryptGmailCredentialSecret(value, getGmailCredentialEncryptionKeys());

export const rotateGmailCredentialSecrets = async <
  TRecord extends {
    encryptedAccessToken: string | null;
    encryptedRefreshToken: string | null;
    id: string;
  },
>(
  record: TRecord
) => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true ||
    serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT === undefined ||
    serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT === "" ||
    ((!record.encryptedAccessToken ||
      !record.encryptedAccessToken.startsWith("v1.")) &&
      (!record.encryptedRefreshToken ||
        !record.encryptedRefreshToken.startsWith("v1.")))
  ) {
    return { record, rotated: false };
  }

  const encryptedAccessToken =
    record.encryptedAccessToken && record.encryptedAccessToken.startsWith("v1.")
      ? encryptSecret(decryptSecret(record.encryptedAccessToken))
      : record.encryptedAccessToken;
  const encryptedRefreshToken =
    record.encryptedRefreshToken &&
    record.encryptedRefreshToken.startsWith("v1.")
      ? encryptSecret(decryptSecret(record.encryptedRefreshToken))
      : record.encryptedRefreshToken;

  const [rotatedCredential] = await db
    .update(gmailCredential)
    .set({
      encryptedAccessToken,
      encryptedRefreshToken,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gmailCredential.mailboxId, record.id),
        sql`${gmailCredential.encryptedAccessToken} is not distinct from ${record.encryptedAccessToken}`,
        sql`${gmailCredential.encryptedRefreshToken} is not distinct from ${record.encryptedRefreshToken}`
      )
    )
    .returning({ id: gmailCredential.mailboxId });

  return {
    record: {
      ...record,
      ...(rotatedCredential === undefined
        ? {}
        : { encryptedAccessToken, encryptedRefreshToken }),
    },
    rotated: rotatedCredential !== undefined,
  };
};

const getGmailRepairRequiredError = (record: {
  emailAddress: string;
  id: string;
}) =>
  new ORPCError("MAILBOX_SCOPE_REPAIR_REQUIRED", {
    data: {
      emailAddress: record.emailAddress,
      mailboxId: record.id,
    },
    message: "Google access needs to be reconnected for this mailbox.",
    status: 409,
  });

const getOwnedGmailCredential = async (mailboxId: string, userId: string) => {
  const [record] = await db
    .select({
      accessTokenExpiresAt: gmailCredential.accessTokenExpiresAt,
      emailAddress: mailbox.emailAddress,
      encryptedAccessToken: gmailCredential.encryptedAccessToken,
      encryptedRefreshToken: gmailCredential.encryptedRefreshToken,
      id: mailbox.id,
      organizationId: mailbox.organizationId,
      scopes: gmailCredential.scopes,
      status: mailbox.status,
    })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.id, mailboxId),
        eq(mailbox.ownerUserId, userId),
        eq(mailbox.provider, "gmail")
      )
    )
    .limit(1);

  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  await assertGmailAccessAllowed(userId);
  await assertTeamActive(record.organizationId);
  const rotated = await rotateGmailCredentialSecrets(record);
  return rotated.record;
};

type GmailAuthorization = GmailMailboxOwner & { signal?: AbortSignal };
type GmailCredentialSnapshot = Awaited<
  ReturnType<typeof getOwnedGmailCredential>
>;
type AuthorizedGmailAccess = {
  accessToken: string;
  mailbox: GmailCredentialSnapshot;
};

type PendingGmailRefresh = {
  record: GmailCredentialSnapshot;
  result: Promise<AuthorizedGmailAccess | null>;
};

const gmailTokenRefreshes = new WeakMap<
  DatabaseClient,
  Map<string, PendingGmailRefresh>
>();

// OAuth completion takes the mailbox lock before writing its credentials.
const lockGmailMailbox = async (
  tx: DatabaseTransaction,
  input: GmailMailboxOwner
) => {
  const [locked] = await tx
    .select({ status: mailbox.status })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.ownerUserId, input.userId)
      )
    )
    .for("update");
  if (locked === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  return locked.status;
};

const sameCredential = (record: GmailCredentialSnapshot) =>
  and(
    eq(gmailCredential.mailboxId, record.id),
    sql`${gmailCredential.encryptedAccessToken} is not distinct from ${record.encryptedAccessToken}`,
    sql`${gmailCredential.encryptedRefreshToken} is not distinct from ${record.encryptedRefreshToken}`
  );

export const markGmailMailboxNeedsReconnect = async (
  input: GmailMailboxOwner,
  record: GmailCredentialSnapshot
) => {
  const marked = await db.transaction(async (tx) => {
    await lockGmailMailbox(tx, input);
    const [credential] = await tx
      .select({ id: gmailCredential.mailboxId })
      .from(gmailCredential)
      .where(sameCredential(record))
      .for("update");
    if (credential === undefined) {
      return false;
    }
    await tx
      .update(mailbox)
      .set({ status: "needs_reconnect", updatedAt: new Date() })
      .where(eq(mailbox.id, input.mailboxId));
    return true;
  });
  if (marked) {
    throw getGmailRepairRequiredError(record);
  }
};

const performGmailAccessTokenRefresh = async (
  input: GmailAuthorization,
  record: GmailCredentialSnapshot
): Promise<AuthorizedGmailAccess | null> => {
  input.signal?.throwIfAborted();
  if (!record.encryptedRefreshToken) {
    await markGmailMailboxNeedsReconnect(input, record);
    return null;
  }

  const config = getGmailOAuthClient();
  const response = await fetch(GOOGLE_TOKEN_URL, {
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: decryptGmailToken(
        record.encryptedRefreshToken,
        input,
        "refresh"
      ),
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
    signal: input.signal,
  });

  if (!response.ok) {
    let errorCode: string | undefined;
    try {
      const errorBody = googleTokenErrorResponseSchema.safeParse(
        await response.json()
      );
      if (errorBody.success) {
        errorCode = errorBody.data.error;
      }
    } catch {
      input.signal?.throwIfAborted();
      errorCode = undefined;
    }
    const isPermanentAuthFailure =
      response.status === 401 ||
      (errorCode !== undefined && permanentGoogleTokenErrors.has(errorCode));

    if (isPermanentAuthFailure) {
      await markGmailMailboxNeedsReconnect(input, record);
      return null;
    }

    throw new Error(
      `Google token refresh failed with status ${response.status}.`
    );
  }

  const refreshed = googleRefreshResponseSchema.parse(await response.json());
  const now = new Date();
  const values = {
    accessTokenExpiresAt: new Date(now.getTime() + refreshed.expires_in * 1000),
    encryptedAccessToken: encryptGmailToken(
      refreshed.access_token,
      input,
      "access"
    ),
    scopes: refreshed.scope ?? record.scopes,
    updatedAt: now,
  };
  const changed = await db.transaction(async (tx) => {
    const status = await lockGmailMailbox(tx, input);
    const [updated] = await tx
      .update(gmailCredential)
      .set(values)
      .where(sameCredential(record))
      .returning({ mailboxId: gmailCredential.mailboxId });
    if (updated === undefined) {
      return false;
    }
    if (status === "needs_reconnect") {
      await tx
        .update(mailbox)
        .set({ status: "connected", updatedAt: now })
        .where(eq(mailbox.id, record.id));
    }
    return true;
  });
  if (!changed) {
    return null;
  }
  return {
    accessToken: refreshed.access_token,
    mailbox: { ...record, ...values, status: "connected" },
  };
};

const refreshGmailAccessToken = async (
  input: GmailAuthorization,
  record: GmailCredentialSnapshot
): Promise<AuthorizedGmailAccess | null> => {
  // A bounded call must use its own deadline without canceling a shared refresh.
  if (input.signal !== undefined) {
    return await performGmailAccessTokenRefresh(input, record);
  }
  return await withRequestDatabaseClient(async (client) => {
    const refreshes =
      gmailTokenRefreshes.get(client) ?? new Map<string, PendingGmailRefresh>();
    gmailTokenRefreshes.set(client, refreshes);
    const existing = refreshes.get(record.id);
    if (
      existing !== undefined &&
      existing.record.encryptedAccessToken === record.encryptedAccessToken &&
      existing.record.encryptedRefreshToken === record.encryptedRefreshToken
    ) {
      return await existing.result;
    }
    const result = performGmailAccessTokenRefresh(input, record);
    refreshes.set(record.id, { record, result });
    try {
      return await result;
    } finally {
      if (refreshes.get(record.id)?.result === result) {
        refreshes.delete(record.id);
      }
    }
  });
};

export const getAuthorizedGmailMailbox = async (
  input: GmailAuthorization
): Promise<AuthorizedGmailAccess> => {
  let access: AuthorizedGmailAccess | null = null;
  while (access === null) {
    input.signal?.throwIfAborted();
    const record = await getOwnedGmailCredential(input.mailboxId, input.userId);
    input.signal?.throwIfAborted();
    if (record.status === "needs_reconnect") {
      throw getGmailRepairRequiredError(record);
    }

    if (
      record.encryptedAccessToken &&
      record.accessTokenExpiresAt !== null &&
      record.accessTokenExpiresAt.getTime() >
        Date.now() + GMAIL_ACCESS_TOKEN_EXPIRY_BUFFER_MS
    ) {
      return {
        accessToken: decryptGmailToken(
          record.encryptedAccessToken,
          input,
          "access"
        ),
        mailbox: record,
      };
    }

    access = await refreshGmailAccessToken(input, record);
  }
  return access;
};

export const refreshAuthorizedGmailMailbox = async (
  input: GmailAuthorization,
  rejected?: GmailCredentialSnapshot
) => {
  input.signal?.throwIfAborted();
  const record = await getOwnedGmailCredential(input.mailboxId, input.userId);
  input.signal?.throwIfAborted();
  if (record.status === "needs_reconnect") {
    throw getGmailRepairRequiredError(record);
  }
  if (
    rejected !== undefined &&
    (record.encryptedAccessToken !== rejected.encryptedAccessToken ||
      record.encryptedRefreshToken !== rejected.encryptedRefreshToken)
  ) {
    return await getAuthorizedGmailMailbox(input);
  }
  const refreshed = await refreshGmailAccessToken(input, record);
  return refreshed ?? (await getAuthorizedGmailMailbox(input));
};

export const refreshAuthorizedGmailAccessToken = async (
  input: GmailMailboxOwner
) => {
  const { accessToken } = await refreshAuthorizedGmailMailbox(input);
  return accessToken;
};

const isGmailAuthError = (error: unknown) =>
  isGmailServiceError(error) &&
  error.status === 401 &&
  ((typeof error.googleReason === "string" &&
    error.googleReason.toLowerCase() === "autherror") ||
    (typeof error.googleStatus === "string" &&
      error.googleStatus.toUpperCase() === "UNAUTHENTICATED"));

export const runAuthorizedGmailMailbox = async <TValue>(
  input: GmailAuthorization & {
    isUnauthorized?: (error: unknown) => boolean;
    retryUnauthorized?: boolean;
  },
  runner: (accessToken: string) => Promise<TValue>
): Promise<TValue> => {
  const isUnauthorized = input.isUnauthorized ?? isGmailAuthError;
  const { accessToken, mailbox: authorizedMailbox } =
    await getAuthorizedGmailMailbox(input);

  try {
    return await runner(accessToken);
  } catch (error) {
    if (input.retryUnauthorized === false || !isUnauthorized(error)) {
      throw error;
    }
  }

  const refreshed = await refreshAuthorizedGmailMailbox(
    input,
    authorizedMailbox
  );

  try {
    return await runner(refreshed.accessToken);
  } catch (error) {
    if (!isUnauthorized(error)) {
      throw error;
    }

    await markGmailMailboxNeedsReconnect(input, refreshed.mailbox);
    const current = await getAuthorizedGmailMailbox(input);
    return await runner(current.accessToken);
  }
};

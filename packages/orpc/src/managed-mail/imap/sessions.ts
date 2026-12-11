import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { DatabaseExecutor } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import type { ManagedImapRevocationReason } from "@quieter/database/schema";
import {
  mailbox,
  managedImapCredential,
  managedImapSession,
  managedMailboxImapSettings,
} from "@quieter/database/schema";
import { and, eq, isNull } from "drizzle-orm";

import {
  getAuthorizedManagedMailbox,
  lockOrganizationMailboxAccess,
  MAILBOX_PROVIDER_MANAGED,
} from "../../mailbox/access";
import { recordManagedImapAuditEvent } from "./audit";
import type { ManagedImapAuditReason } from "./audit";
import {
  DEFAULT_MANAGED_IMAP_SESSION_TTL_MS,
  getManagedImapRuntimeConfig,
} from "./config";
import {
  computeImapSessionVerifier,
  generateManagedImapSessionToken,
  parseManagedImapPassword,
  parseManagedImapSessionToken,
  runDummyPasswordVerification,
  runDummySessionVerification,
  verifyImapPassword,
  verifyImapSessionToken,
} from "./crypto";
import {
  evaluateManagedImapEligibility,
  normalizeImapUsername,
  resolveManagedImapWriteAccess,
} from "./eligibility";
import type { ManagedImapIneligibleReason } from "./eligibility";

export type ManagedImapSessionAuthorization = {
  canWrite: boolean;
  credentialId: string;
  mailboxId: string;
  organizationId: string;
  userId: string;
};

type AuditContext = {
  actorUserId?: string;
  credentialId?: string;
  mailboxId?: string;
  organizationId?: string;
  sessionId?: string;
};

export const INELIGIBLE_IMAP_MESSAGES: Record<
  ManagedImapIneligibleReason,
  string
> = {
  billing_inactive: "An active team plan is required for IMAP access.",
  domain_unready:
    "IMAP access requires a verified domain with incoming mail enabled.",
  mailbox_disconnected: "Reconnect this mailbox before using IMAP access.",
  mailbox_wildcard_unsupported:
    "IMAP access is only available for named mailbox addresses.",
};

const getOptionalAuthorizedManagedMailbox = async (
  mailboxId: string,
  userId: string,
  database: Pick<typeof db, "select"> = db
) =>
  await getAuthorizedManagedMailbox({ mailboxId, userId }, database).catch(
    (error: unknown) => {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") {
        return null;
      }
      throw error;
    }
  );

export const revokeCredentialAndSessions = async (
  input: {
    credentialId: string;
    mailboxId: string;
    organizationId: string;
    reason: ManagedImapRevocationReason;
    revokedByUserId?: string | null;
    userId: string;
  },
  now: Date,
  database: DatabaseExecutor = db
) => {
  const [revoked] = await database
    .update(managedImapCredential)
    .set({
      revokedAt: now,
      revokedByUserId: input.revokedByUserId ?? null,
      revokedReason: input.reason,
    })
    .where(
      and(
        eq(managedImapCredential.id, input.credentialId),
        isNull(managedImapCredential.revokedAt)
      )
    )
    .returning({ id: managedImapCredential.id });

  await database
    .update(managedImapSession)
    .set({ revokedAt: now, revokedReason: input.reason })
    .where(
      and(
        eq(managedImapSession.credentialId, input.credentialId),
        isNull(managedImapSession.revokedAt)
      )
    );

  if (revoked !== undefined) {
    await recordManagedImapAuditEvent(
      {
        actorUserId: input.revokedByUserId ?? input.userId,
        credentialId: input.credentialId,
        eventType: "credential_revoked",
        mailboxId: input.mailboxId,
        organizationId: input.organizationId,
        outcome: "succeeded",
        reason: input.reason,
      },
      database
    );
  }
};

const failAuth = async (
  reason: ManagedImapAuditReason,
  options: {
    code?: "FORBIDDEN" | "SERVICE_UNAVAILABLE" | "UNAUTHORIZED";
    context?: AuditContext;
    message?: string;
  } = {}
): Promise<never> => {
  await recordManagedImapAuditEvent({
    ...options.context,
    eventType: "auth_failed",
    outcome: "denied",
    reason,
  });
  throw new ORPCError(options.code ?? "UNAUTHORIZED", {
    message: options.message ?? "Invalid IMAP credentials.",
  });
};

const denySession = async (
  reason: ManagedImapAuditReason,
  options: {
    code?: "FORBIDDEN" | "SERVICE_UNAVAILABLE" | "UNAUTHORIZED";
    context?: AuditContext;
    database: DatabaseExecutor;
    message?: string;
    transactional: boolean;
  }
): Promise<never> => {
  if (!options.transactional) {
    await recordManagedImapAuditEvent(
      {
        ...options.context,
        eventType: "session_denied",
        outcome: "denied",
        reason,
      },
      options.database
    );
  }
  throw new ORPCError(options.code ?? "UNAUTHORIZED", {
    message: options.message ?? "Invalid IMAP session.",
  });
};

const mailboxProjection = {
  emailAddress: mailbox.emailAddress,
  organizationId: mailbox.organizationId,
  provider: mailbox.provider,
  status: mailbox.status,
};

const loadSessionRecord = async (
  lookupId: string,
  database: DatabaseExecutor,
  lockForWrite: boolean
) => {
  if (!lockForWrite) {
    const [row] = await database
      .select({
        credential: managedImapCredential,
        imapEnabled: managedMailboxImapSettings.enabled,
        mailbox: mailboxProjection,
        session: managedImapSession,
      })
      .from(managedImapSession)
      .innerJoin(
        managedImapCredential,
        eq(managedImapCredential.id, managedImapSession.credentialId)
      )
      .innerJoin(mailbox, eq(mailbox.id, managedImapSession.mailboxId))
      .leftJoin(
        managedMailboxImapSettings,
        eq(managedMailboxImapSettings.mailboxId, managedImapSession.mailboxId)
      )
      .where(eq(managedImapSession.lookupId, lookupId))
      .limit(1);
    return row ?? null;
  }

  // Lock organization mailbox access -> settings -> credential -> session in
  // canonical order with shared locks, leaving the mailbox row unlocked so
  // journal writes never upgrade its lock.
  const [pointer] = await database
    .select({
      credentialId: managedImapSession.credentialId,
      id: managedImapSession.id,
      mailboxId: managedImapSession.mailboxId,
      organizationId: managedImapSession.organizationId,
    })
    .from(managedImapSession)
    .where(eq(managedImapSession.lookupId, lookupId))
    .limit(1);
  if (pointer === undefined) {
    return null;
  }

  await lockOrganizationMailboxAccess(
    database,
    pointer.organizationId,
    "shared"
  );

  const [settingsRow] = await database
    .select({ enabled: managedMailboxImapSettings.enabled })
    .from(managedMailboxImapSettings)
    .where(eq(managedMailboxImapSettings.mailboxId, pointer.mailboxId))
    .for("share");

  const [credential] = await database
    .select()
    .from(managedImapCredential)
    .where(eq(managedImapCredential.id, pointer.credentialId))
    .for("share");

  const [session] = await database
    .select()
    .from(managedImapSession)
    .where(eq(managedImapSession.id, pointer.id))
    .for("share");

  const [mailboxRow] = await database
    .select(mailboxProjection)
    .from(mailbox)
    .where(eq(mailbox.id, pointer.mailboxId))
    .limit(1);

  if (
    credential === undefined ||
    session === undefined ||
    mailboxRow === undefined
  ) {
    return null;
  }
  return {
    credential,
    imapEnabled: settingsRow?.enabled ?? null,
    mailbox: mailboxRow,
    session,
  };
};

export const loginManagedImap = async (input: {
  password: string;
  username: string;
}): Promise<{ sessionToken: string }> => {
  const runtime = getManagedImapRuntimeConfig();
  if (!runtime.available) {
    return await failAuth("boot_disabled", {
      code: "SERVICE_UNAVAILABLE",
      message: "IMAP access is currently unavailable.",
    });
  }

  const username = normalizeImapUsername(input.username);
  const parsedPassword = parseManagedImapPassword(input.password);
  if (username === "" || parsedPassword === null) {
    runDummyPasswordVerification(runtime.credentialSecret, input.password);
    return await failAuth("invalid_credentials");
  }

  const [record] = await db
    .select({
      credential: managedImapCredential,
      imapEnabled: managedMailboxImapSettings.enabled,
      mailbox: mailboxProjection,
    })
    .from(managedImapCredential)
    .innerJoin(mailbox, eq(mailbox.id, managedImapCredential.mailboxId))
    .leftJoin(
      managedMailboxImapSettings,
      eq(managedMailboxImapSettings.mailboxId, managedImapCredential.mailboxId)
    )
    .where(eq(managedImapCredential.lookupId, parsedPassword.lookupId))
    .limit(1);

  if (record === undefined) {
    runDummyPasswordVerification(
      runtime.credentialSecret,
      parsedPassword.secret
    );
    return await failAuth("invalid_credentials");
  }

  const { credential, mailbox: liveMailbox } = record;
  const context: AuditContext = {
    actorUserId: credential.userId,
    credentialId: credential.id,
    mailboxId: credential.mailboxId,
    organizationId: credential.organizationId,
  };

  if (
    !verifyImapPassword(
      runtime.credentialSecret,
      credential,
      parsedPassword.secret,
      credential.secretVerifier
    )
  ) {
    return await failAuth("invalid_credentials", { context });
  }

  const now = new Date();
  const liveEmail = normalizeImapUsername(liveMailbox.emailAddress);
  if (
    liveMailbox.provider !== MAILBOX_PROVIDER_MANAGED ||
    liveMailbox.organizationId !== credential.organizationId
  ) {
    return await failAuth("scope_mismatch", { context });
  }
  if (credential.mailboxEmailAddress !== liveEmail) {
    await revokeCredentialAndSessions(
      {
        credentialId: credential.id,
        mailboxId: credential.mailboxId,
        organizationId: credential.organizationId,
        reason: "mailbox_renamed",
        userId: credential.userId,
      },
      now
    );
    return await failAuth("mailbox_renamed", { context });
  }
  if (username !== liveEmail) {
    return await failAuth("username_mismatch", { context });
  }
  if (credential.revokedAt !== null) {
    return await failAuth("credential_revoked", { context });
  }
  if (credential.expiresAt <= now) {
    return await failAuth("credential_expired", { context });
  }
  if (record.imapEnabled !== true) {
    await revokeCredentialAndSessions(
      {
        credentialId: credential.id,
        mailboxId: credential.mailboxId,
        organizationId: credential.organizationId,
        reason: "mailbox_opt_out",
        userId: credential.userId,
      },
      now
    );
    return await failAuth("mailbox_opt_out", {
      context,
      message: "IMAP access is disabled for this mailbox.",
    });
  }

  const authorized = await getOptionalAuthorizedManagedMailbox(
    credential.mailboxId,
    credential.userId
  );
  if (
    authorized === null ||
    authorized.organizationId !== credential.organizationId
  ) {
    await revokeCredentialAndSessions(
      {
        credentialId: credential.id,
        mailboxId: credential.mailboxId,
        organizationId: credential.organizationId,
        reason: "grant_lost",
        userId: credential.userId,
      },
      now
    );
    return await failAuth("grant_lost", { context });
  }

  const eligibility = await evaluateManagedImapEligibility({
    emailAddress: liveMailbox.emailAddress,
    organizationId: credential.organizationId,
    status: liveMailbox.status,
  });
  if (!eligibility.eligible) {
    return await failAuth(eligibility.reason, {
      code: "FORBIDDEN",
      context,
      message: INELIGIBLE_IMAP_MESSAGES[eligibility.reason],
    });
  }

  const { lookupId, secret, sessionToken } = generateManagedImapSessionToken();
  const sessionId = randomUUID();

  await db.transaction(async (tx) => {
    await lockOrganizationMailboxAccess(
      tx,
      credential.organizationId,
      "shared"
    );

    const [lockedSettings] = await tx
      .select({ enabled: managedMailboxImapSettings.enabled })
      .from(managedMailboxImapSettings)
      .where(eq(managedMailboxImapSettings.mailboxId, credential.mailboxId))
      .for("share");

    const [lockedCredential] = await tx
      .select()
      .from(managedImapCredential)
      .where(eq(managedImapCredential.id, credential.id))
      .for("update");

    const [currentMailbox] = await tx
      .select(mailboxProjection)
      .from(mailbox)
      .where(eq(mailbox.id, credential.mailboxId))
      .limit(1);

    const liveAuthorized = await getOptionalAuthorizedManagedMailbox(
      credential.mailboxId,
      credential.userId,
      tx
    );

    if (
      !lockedSettings?.enabled ||
      lockedCredential === undefined ||
      lockedCredential.revokedAt !== null ||
      lockedCredential.expiresAt <= now ||
      currentMailbox === undefined ||
      currentMailbox.organizationId !== credential.organizationId ||
      normalizeImapUsername(currentMailbox.emailAddress) !==
        lockedCredential.mailboxEmailAddress ||
      liveAuthorized === null ||
      liveAuthorized.organizationId !== credential.organizationId
    ) {
      throw new ORPCError("UNAUTHORIZED", {
        message: "Invalid IMAP credentials.",
      });
    }

    const sessionExpiresAt = new Date(
      Math.min(
        now.getTime() + DEFAULT_MANAGED_IMAP_SESSION_TTL_MS,
        lockedCredential.expiresAt.getTime()
      )
    );
    if (sessionExpiresAt <= now) {
      throw new ORPCError("UNAUTHORIZED", {
        message: "Invalid IMAP credentials.",
      });
    }

    const tokenVerifier = computeImapSessionVerifier(
      runtime.credentialSecret,
      {
        credentialId: lockedCredential.id,
        lookupId,
        mailboxEmailAddress: lockedCredential.mailboxEmailAddress,
        mailboxId: credential.mailboxId,
        organizationId: credential.organizationId,
        scope: lockedCredential.scope,
        userId: credential.userId,
      },
      secret
    );

    await tx.insert(managedImapSession).values({
      createdAt: now,
      credentialId: lockedCredential.id,
      expiresAt: sessionExpiresAt,
      id: sessionId,
      lastUsedAt: now,
      lookupId,
      mailboxEmailAddress: lockedCredential.mailboxEmailAddress,
      mailboxId: credential.mailboxId,
      organizationId: credential.organizationId,
      scope: lockedCredential.scope,
      tokenVerifier,
      userId: credential.userId,
    });

    await tx
      .update(managedImapCredential)
      .set({ lastUsedAt: now })
      .where(eq(managedImapCredential.id, lockedCredential.id));

    await recordManagedImapAuditEvent(
      {
        ...context,
        eventType: "auth_succeeded",
        outcome: "succeeded",
        sessionId,
      },
      tx
    );
  });

  return { sessionToken };
};

export const authorizeManagedImapSession = async (
  input: {
    requireWrite?: boolean;
    sessionToken: string;
  },
  tx?: DatabaseExecutor
): Promise<ManagedImapSessionAuthorization> => {
  const database = tx ?? db;
  const transactional = tx !== undefined;
  const baseDeny = { database, transactional };

  const runtime = getManagedImapRuntimeConfig();
  if (!runtime.available) {
    return await denySession("boot_disabled", {
      ...baseDeny,
      code: "SERVICE_UNAVAILABLE",
      message: "IMAP access is currently unavailable.",
    });
  }

  const parsedToken = parseManagedImapSessionToken(input.sessionToken);
  if (parsedToken === null) {
    runDummySessionVerification(runtime.credentialSecret, input.sessionToken);
    return await denySession("invalid_session", baseDeny);
  }

  const record = await loadSessionRecord(
    parsedToken.lookupId,
    database,
    transactional && input.requireWrite === true
  );
  if (record === null) {
    runDummySessionVerification(runtime.credentialSecret, parsedToken.secret);
    return await denySession("invalid_session", baseDeny);
  }

  const { credential, imapEnabled, mailbox: liveMailbox, session } = record;
  const context: AuditContext = {
    actorUserId: session.userId,
    credentialId: credential.id,
    mailboxId: session.mailboxId,
    organizationId: session.organizationId,
    sessionId: session.id,
  };

  if (
    !verifyImapSessionToken(
      runtime.credentialSecret,
      session,
      parsedToken.secret,
      session.tokenVerifier
    )
  ) {
    return await denySession("invalid_session", { ...baseDeny, context });
  }

  if (
    liveMailbox.provider !== MAILBOX_PROVIDER_MANAGED ||
    session.userId !== credential.userId ||
    session.organizationId !== credential.organizationId ||
    session.organizationId !== liveMailbox.organizationId ||
    session.mailboxId !== credential.mailboxId ||
    session.scope !== credential.scope
  ) {
    return await denySession("scope_mismatch", { ...baseDeny, context });
  }

  const liveEmail = normalizeImapUsername(liveMailbox.emailAddress);
  if (
    session.mailboxEmailAddress !== liveEmail ||
    credential.mailboxEmailAddress !== liveEmail
  ) {
    return await denySession("mailbox_renamed", {
      ...baseDeny,
      context,
      message: "IMAP session is no longer valid.",
    });
  }

  const now = new Date();
  if (session.revokedAt !== null) {
    return await denySession("session_revoked", {
      ...baseDeny,
      context,
      message: "IMAP session has been revoked.",
    });
  }
  if (session.expiresAt <= now) {
    return await denySession("session_expired", {
      ...baseDeny,
      context,
      message: "IMAP session has expired.",
    });
  }
  if (credential.revokedAt !== null) {
    return await denySession("credential_revoked", {
      ...baseDeny,
      context,
      message: "IMAP credential has been revoked.",
    });
  }
  if (credential.expiresAt <= now) {
    return await denySession("credential_expired", {
      ...baseDeny,
      context,
      message: "IMAP credential has expired.",
    });
  }
  if (imapEnabled !== true) {
    return await denySession("mailbox_opt_out", {
      ...baseDeny,
      context,
      message: "IMAP access is disabled for this mailbox.",
    });
  }

  const authorized = await getOptionalAuthorizedManagedMailbox(
    session.mailboxId,
    session.userId,
    database
  );
  if (
    authorized === null ||
    authorized.organizationId !== session.organizationId ||
    normalizeImapUsername(authorized.emailAddress) !==
      session.mailboxEmailAddress
  ) {
    return await denySession("grant_lost", {
      ...baseDeny,
      context,
      message: "Mailbox access was revoked.",
    });
  }

  const eligibility = await evaluateManagedImapEligibility(
    {
      emailAddress: authorized.emailAddress,
      organizationId: authorized.organizationId,
      status: liveMailbox.status,
    },
    { database, transactional }
  );
  if (!eligibility.eligible) {
    return await denySession(eligibility.reason, {
      ...baseDeny,
      code: "UNAUTHORIZED",
      context,
      message: INELIGIBLE_IMAP_MESSAGES[eligibility.reason],
    });
  }

  const canWrite = resolveManagedImapWriteAccess({
    credentialScope: credential.scope,
    role: authorized.role,
    sessionScope: session.scope,
  });
  if (input.requireWrite === true && !canWrite) {
    return await denySession("write_not_permitted", {
      ...baseDeny,
      code: "FORBIDDEN",
      context,
      message: "This IMAP session does not have write access.",
    });
  }

  return {
    canWrite,
    credentialId: credential.id,
    mailboxId: session.mailboxId,
    organizationId: session.organizationId,
    userId: session.userId,
  };
};

export const revokeManagedImapSession = async (
  input: { sessionToken: string },
  tx?: DatabaseExecutor
): Promise<{ revoked: boolean }> => {
  const runtime = getManagedImapRuntimeConfig();
  if (!runtime.available) {
    return { revoked: false };
  }
  const parsedToken = parseManagedImapSessionToken(input.sessionToken);
  if (parsedToken === null) {
    runDummySessionVerification(runtime.credentialSecret, input.sessionToken);
    return { revoked: false };
  }

  const database = tx ?? db;
  const [session] = await database
    .select()
    .from(managedImapSession)
    .where(eq(managedImapSession.lookupId, parsedToken.lookupId))
    .limit(1);

  if (session === undefined) {
    runDummySessionVerification(runtime.credentialSecret, parsedToken.secret);
    return { revoked: false };
  }

  if (
    !verifyImapSessionToken(
      runtime.credentialSecret,
      session,
      parsedToken.secret,
      session.tokenVerifier
    )
  ) {
    return { revoked: false };
  }
  if (session.revokedAt !== null) {
    return { revoked: true };
  }

  await database
    .update(managedImapSession)
    .set({ revokedAt: new Date(), revokedReason: "explicit_revoke" })
    .where(
      and(
        eq(managedImapSession.id, session.id),
        isNull(managedImapSession.revokedAt)
      )
    );

  await recordManagedImapAuditEvent(
    {
      actorUserId: session.userId,
      credentialId: session.credentialId,
      eventType: "session_revoked",
      mailboxId: session.mailboxId,
      organizationId: session.organizationId,
      outcome: "succeeded",
      reason: "explicit_revoke",
      sessionId: session.id,
    },
    database
  );
  return { revoked: true };
};

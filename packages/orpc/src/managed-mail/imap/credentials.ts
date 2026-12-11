import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { DatabaseTransaction } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import type { ManagedImapCredentialScope } from "@quieter/database/schema";
import {
  mailbox,
  managedImapCredential,
  managedImapSession,
  managedMailboxImapSettings,
  member,
  user,
} from "@quieter/database/schema";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";

import {
  getAuthorizedManagedMailbox,
  MAILBOX_PROVIDER_MANAGED,
} from "../../mailbox/access";
import { recordManagedImapAuditEvent } from "./audit";
import {
  DEFAULT_MANAGED_IMAP_CREDENTIAL_TTL_MS,
  getManagedImapRuntimeConfig,
  MAX_ACTIVE_IMAP_CREDENTIALS_PER_USER_MAILBOX,
} from "./config";
import type { ManagedImapEndpoint } from "./config";
import {
  computeImapPasswordVerifier,
  generateManagedImapPassword,
} from "./crypto";
import {
  evaluateManagedImapEligibility,
  normalizeImapUsername,
  resolveManagedImapRoleWriteCapability,
} from "./eligibility";
import {
  INELIGIBLE_IMAP_MESSAGES,
  revokeCredentialAndSessions,
} from "./sessions";

export {
  getManagedImapRuntimeConfig,
  parseImapEndpoint,
  verifyImapGatewayToken,
} from "./config";
export type { ManagedImapEndpoint, ManagedImapRuntimeConfig } from "./config";
export {
  authorizeManagedImapSession,
  loginManagedImap,
  revokeManagedImapSession,
} from "./sessions";
export type { ManagedImapSessionAuthorization } from "./sessions";

export type ManagedImapCredentialSummary = {
  createdAt: string;
  expiresAt: string;
  id: string;
  label: string;
  lastUsedAt: string | null;
  scope: ManagedImapCredentialScope;
};

export type ManagedImapSettings = {
  available: boolean;
  canManage: boolean;
  canWrite: boolean;
  credentials: ManagedImapCredentialSummary[];
  enabled: boolean;
  endpoint: ManagedImapEndpoint | null;
  username: string;
};

export type ManagedImapIssuedCredential = {
  credential: ManagedImapCredentialSummary;
  password: string;
};

const formatCredentialSummary = (row: {
  createdAt: Date;
  expiresAt: Date;
  id: string;
  label: string;
  lastUsedAt: Date | null;
  scope: ManagedImapCredentialScope;
}): ManagedImapCredentialSummary => ({
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  id: row.id,
  label: row.label,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  scope: row.scope,
});

const loadManagedMailboxState = async (
  mailboxId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const [row] = await database
    .select({
      emailAddress: mailbox.emailAddress,
      enabled: managedMailboxImapSettings.enabled,
      id: mailbox.id,
      organizationId: mailbox.organizationId,
      status: mailbox.status,
    })
    .from(mailbox)
    .leftJoin(
      managedMailboxImapSettings,
      eq(managedMailboxImapSettings.mailboxId, mailbox.id)
    )
    .where(
      and(
        eq(mailbox.id, mailboxId),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
      )
    )
    .limit(1);

  if (row === undefined || row.organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "Managed mailbox not found." });
  }
  return {
    emailAddress: row.emailAddress,
    enabled: row.enabled === true,
    id: row.id,
    organizationId: row.organizationId,
    status: row.status,
  };
};

const requireAvailableRuntime = () => {
  const runtime = getManagedImapRuntimeConfig();
  if (!runtime.available) {
    throw new ORPCError("FORBIDDEN", {
      message: "IMAP access is not available right now.",
    });
  }
  return runtime;
};

const assertMailboxEligible = async (
  mailboxState: Pick<
    Awaited<ReturnType<typeof loadManagedMailboxState>>,
    "emailAddress" | "organizationId" | "status"
  >,
  options: {
    database?: Pick<typeof db, "select">;
    transactional?: boolean;
  } = {}
) => {
  const eligibility = await evaluateManagedImapEligibility(
    mailboxState,
    options
  );
  if (!eligibility.eligible) {
    throw new ORPCError("FORBIDDEN", {
      message: INELIGIBLE_IMAP_MESSAGES[eligibility.reason],
    });
  }
  return eligibility;
};

const lockOptedInMailboxForCredentialWrite = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; organizationId: string; userId: string }
) => {
  await lockOrganizationMailboxAccess(tx, input.organizationId, "shared");
  const [settings] = await tx
    .select({ enabled: managedMailboxImapSettings.enabled })
    .from(managedMailboxImapSettings)
    .where(eq(managedMailboxImapSettings.mailboxId, input.mailboxId))
    .for("share");
  if (!settings?.enabled) {
    throw new ORPCError("FORBIDDEN", {
      message: "Enable IMAP access for this mailbox first.",
    });
  }
  const authorized = await getAuthorizedManagedMailbox(input, tx);
  const mailboxState = await loadManagedMailboxState(input.mailboxId, tx);
  const eligibility = await assertMailboxEligible(mailboxState, {
    database: tx,
    transactional: true,
  });
  return {
    authorized,
    normalizedEmailAddress: eligibility.normalizedEmailAddress,
    organizationId: mailboxState.organizationId,
  };
};

const lockUserAndOrganizationMembership = async (
  tx: DatabaseTransaction,
  input: { organizationId: string; userId: string }
): Promise<string | null> => {
  const [lockedUser] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, input.userId))
    .for("key share");
  if (lockedUser === undefined) {
    return null;
  }

  const [membership] = await tx
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        eq(member.organizationId, input.organizationId),
        eq(member.userId, input.userId)
      )
    )
    .for("key share");
  return membership?.id ?? null;
};

const insertManagedImapCredential = async (
  tx: DatabaseTransaction,
  input: {
    credentialSecret: string;
    label: string;
    mailboxEmailAddress: string;
    mailboxId: string;
    memberId: string;
    now: Date;
    organizationId: string;
    scope: ManagedImapCredentialScope;
    userId: string;
  }
): Promise<ManagedImapIssuedCredential> => {
  const credentialId = randomUUID();
  const expiresAt = new Date(
    input.now.getTime() + DEFAULT_MANAGED_IMAP_CREDENTIAL_TTL_MS
  );
  const { lookupId, password, secret } = generateManagedImapPassword();
  const secretVerifier = computeImapPasswordVerifier({
    binding: {
      lookupId,
      mailboxEmailAddress: input.mailboxEmailAddress,
      mailboxId: input.mailboxId,
      organizationId: input.organizationId,
      scope: input.scope,
      userId: input.userId,
    },
    rawSecret: secret,
    secretKey: input.credentialSecret,
  });

  await tx.insert(managedImapCredential).values({
    createdAt: input.now,
    expiresAt,
    id: credentialId,
    label: input.label,
    lastUsedAt: null,
    lookupId,
    mailboxEmailAddress: input.mailboxEmailAddress,
    mailboxId: input.mailboxId,
    memberId: input.memberId,
    organizationId: input.organizationId,
    scope: input.scope,
    secretVerifier,
    userId: input.userId,
  });

  return {
    credential: formatCredentialSummary({
      createdAt: input.now,
      expiresAt,
      id: credentialId,
      label: input.label,
      lastUsedAt: null,
      scope: input.scope,
    }),
    password,
  };
};

export const getManagedImapSettings = async (input: {
  mailboxId: string;
  userId: string;
}): Promise<ManagedImapSettings> => {
  const authorized = await getAuthorizedManagedMailbox(input);
  const now = new Date();
  const normalizedUsername = normalizeImapUsername(authorized.emailAddress);
  const [mailboxState, credentialRows] = await Promise.all([
    loadManagedMailboxState(input.mailboxId),
    db
      .select({
        createdAt: managedImapCredential.createdAt,
        expiresAt: managedImapCredential.expiresAt,
        id: managedImapCredential.id,
        label: managedImapCredential.label,
        lastUsedAt: managedImapCredential.lastUsedAt,
        scope: managedImapCredential.scope,
      })
      .from(managedImapCredential)
      .where(
        and(
          eq(managedImapCredential.mailboxId, input.mailboxId),
          eq(managedImapCredential.userId, input.userId),
          eq(managedImapCredential.mailboxEmailAddress, normalizedUsername),
          isNull(managedImapCredential.revokedAt),
          gt(managedImapCredential.expiresAt, now)
        )
      )
      .orderBy(desc(managedImapCredential.createdAt)),
  ]);

  const runtime = getManagedImapRuntimeConfig();
  let available = false;
  if (runtime.available) {
    const eligibility = await evaluateManagedImapEligibility(mailboxState);
    available = eligibility.eligible;
  }

  return {
    available,
    canManage: authorized.role === "manager",
    canWrite: resolveManagedImapRoleWriteCapability(authorized.role),
    credentials: credentialRows.map(formatCredentialSummary),
    enabled: mailboxState.enabled,
    endpoint: available && runtime.available ? runtime.endpoint : null,
    username: normalizedUsername,
  };
};

export const setManagedImapEnabled = async (input: {
  enabled: boolean;
  mailboxId: string;
  userId: string;
}): Promise<{ enabled: boolean; mailboxId: string }> => {
  const authorized = await getAuthorizedManagedMailbox(input);
  if (authorized.role !== "manager") {
    throw new ORPCError("FORBIDDEN", {
      message: "Only mailbox managers can change IMAP settings.",
    });
  }

  if (input.enabled) {
    requireAvailableRuntime();
    await assertMailboxEligible(await loadManagedMailboxState(input.mailboxId));
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await lockOrganizationMailboxAccess(
      tx,
      authorized.organizationId,
      "shared"
    );
    await tx
      .insert(managedMailboxImapSettings)
      .values({
        createdAt: now,
        enabled: false,
        mailboxId: input.mailboxId,
        updatedAt: now,
        updatedByUserId: input.userId,
      })
      .onConflictDoNothing({ target: managedMailboxImapSettings.mailboxId });

    await tx
      .select({ enabled: managedMailboxImapSettings.enabled })
      .from(managedMailboxImapSettings)
      .where(eq(managedMailboxImapSettings.mailboxId, input.mailboxId))
      .for("update");

    const memberId = await lockUserAndOrganizationMembership(tx, {
      organizationId: authorized.organizationId,
      userId: input.userId,
    });
    if (memberId === null) {
      throw new ORPCError("NOT_FOUND", {
        message: "Managed mailbox not found.",
      });
    }
    const liveAuthorized = await getAuthorizedManagedMailbox(
      { mailboxId: input.mailboxId, userId: input.userId },
      tx
    );
    if (liveAuthorized.role !== "manager") {
      throw new ORPCError("FORBIDDEN", {
        message: "Only mailbox managers can change IMAP settings.",
      });
    }

    const mailboxState = await loadManagedMailboxState(input.mailboxId, tx);
    if (input.enabled) {
      await assertMailboxEligible(mailboxState, {
        database: tx,
        transactional: true,
      });
    }

    await tx
      .update(managedMailboxImapSettings)
      .set({
        enabled: input.enabled,
        updatedAt: now,
        updatedByUserId: input.userId,
      })
      .where(eq(managedMailboxImapSettings.mailboxId, input.mailboxId));

    if (!input.enabled) {
      const revokedCredentials = await tx
        .update(managedImapCredential)
        .set({
          revokedAt: now,
          revokedByUserId: input.userId,
          revokedReason: "mailbox_opt_out",
        })
        .where(
          and(
            eq(managedImapCredential.mailboxId, input.mailboxId),
            isNull(managedImapCredential.revokedAt)
          )
        )
        .returning({ id: managedImapCredential.id });

      await tx
        .update(managedImapSession)
        .set({ revokedAt: now, revokedReason: "mailbox_opt_out" })
        .where(
          and(
            eq(managedImapSession.mailboxId, input.mailboxId),
            isNull(managedImapSession.revokedAt)
          )
        );

      for (const revoked of revokedCredentials) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Keep audit rows ordered inside the opt-out transaction.
        await recordManagedImapAuditEvent(
          {
            actorUserId: input.userId,
            credentialId: revoked.id,
            eventType: "credential_revoked",
            mailboxId: input.mailboxId,
            organizationId: mailboxState.organizationId,
            outcome: "succeeded",
            reason: "mailbox_opt_out",
          },
          tx
        );
      }
    }

    await recordManagedImapAuditEvent(
      {
        actorUserId: input.userId,
        eventType: input.enabled ? "settings_enabled" : "settings_disabled",
        mailboxId: input.mailboxId,
        organizationId: mailboxState.organizationId,
        outcome: "succeeded",
        reason: input.enabled ? null : "mailbox_opt_out",
      },
      tx
    );
  });

  return { enabled: input.enabled, mailboxId: input.mailboxId };
};

export const createManagedImapCredential = async (input: {
  label: string;
  mailboxId: string;
  scope?: ManagedImapCredentialScope;
  userId: string;
}): Promise<ManagedImapIssuedCredential> => {
  const label = input.label.trim();
  if (label.length === 0 || label.length > 64) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Enter an app name between 1 and 64 characters.",
    });
  }

  const authorized = await getAuthorizedManagedMailbox(input);
  const runtime = requireAvailableRuntime();
  const mailboxState = await loadManagedMailboxState(input.mailboxId);
  if (!mailboxState.enabled) {
    throw new ORPCError("FORBIDDEN", {
      message: "Enable IMAP access for this mailbox first.",
    });
  }
  await assertMailboxEligible(mailboxState);
  if (
    input.scope === "read_write" &&
    !resolveManagedImapRoleWriteCapability(authorized.role)
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Your mailbox role only allows read-only access.",
    });
  }

  return await db.transaction(async (tx) => {
    const locked = await lockOptedInMailboxForCredentialWrite(tx, {
      mailboxId: input.mailboxId,
      organizationId: mailboxState.organizationId,
      userId: input.userId,
    });
    const roleCanWrite = resolveManagedImapRoleWriteCapability(
      locked.authorized.role
    );
    if (input.scope === "read_write" && !roleCanWrite) {
      throw new ORPCError("FORBIDDEN", {
        message: "Your mailbox role only allows read-only access.",
      });
    }
    const scope: ManagedImapCredentialScope =
      input.scope ?? (roleCanWrite ? "read_write" : "read_only");

    const limitLockKey = JSON.stringify([
      "managed-imap-credential-limit",
      input.mailboxId,
      input.userId,
    ]);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${limitLockKey}, 0))`
    );

    const memberId = await lockUserAndOrganizationMembership(tx, {
      organizationId: locked.organizationId,
      userId: input.userId,
    });
    if (memberId === null) {
      throw new ORPCError("NOT_FOUND", {
        message: "Managed mailbox not found.",
      });
    }

    const now = new Date();
    const [activeCount] = await tx
      .select({ total: count() })
      .from(managedImapCredential)
      .where(
        and(
          eq(managedImapCredential.mailboxId, input.mailboxId),
          eq(managedImapCredential.userId, input.userId),
          eq(
            managedImapCredential.mailboxEmailAddress,
            locked.normalizedEmailAddress
          ),
          isNull(managedImapCredential.revokedAt),
          gt(managedImapCredential.expiresAt, now)
        )
      );
    if (
      (activeCount?.total ?? 0) >= MAX_ACTIVE_IMAP_CREDENTIALS_PER_USER_MAILBOX
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Revoke an existing app password before creating another.",
      });
    }

    const issued = await insertManagedImapCredential(tx, {
      credentialSecret: runtime.credentialSecret,
      label,
      mailboxEmailAddress: locked.normalizedEmailAddress,
      mailboxId: input.mailboxId,
      memberId,
      now,
      organizationId: locked.organizationId,
      scope,
      userId: input.userId,
    });

    await recordManagedImapAuditEvent(
      {
        actorUserId: input.userId,
        credentialId: issued.credential.id,
        eventType: "credential_created",
        mailboxId: input.mailboxId,
        organizationId: locked.organizationId,
        outcome: "succeeded",
      },
      tx
    );
    return issued;
  });
};

export const rotateManagedImapCredential = async (input: {
  credentialId: string;
  mailboxId: string;
  userId: string;
}): Promise<ManagedImapIssuedCredential> => {
  await getAuthorizedManagedMailbox(input);
  const runtime = requireAvailableRuntime();
  const mailboxState = await loadManagedMailboxState(input.mailboxId);
  if (!mailboxState.enabled) {
    throw new ORPCError("FORBIDDEN", {
      message: "Enable IMAP access for this mailbox first.",
    });
  }
  await assertMailboxEligible(mailboxState);

  return await db.transaction(async (tx) => {
    const locked = await lockOptedInMailboxForCredentialWrite(tx, {
      mailboxId: input.mailboxId,
      organizationId: mailboxState.organizationId,
      userId: input.userId,
    });
    const memberId = await lockUserAndOrganizationMembership(tx, {
      organizationId: locked.organizationId,
      userId: input.userId,
    });
    if (memberId === null) {
      throw new ORPCError("NOT_FOUND", {
        message: "Managed mailbox not found.",
      });
    }
    const [existing] = await tx
      .select({
        expiresAt: managedImapCredential.expiresAt,
        id: managedImapCredential.id,
        label: managedImapCredential.label,
        mailboxEmailAddress: managedImapCredential.mailboxEmailAddress,
        revokedAt: managedImapCredential.revokedAt,
        scope: managedImapCredential.scope,
      })
      .from(managedImapCredential)
      .where(
        and(
          eq(managedImapCredential.id, input.credentialId),
          eq(managedImapCredential.mailboxId, input.mailboxId),
          eq(managedImapCredential.userId, input.userId)
        )
      )
      .for("update");

    const now = new Date();
    if (
      existing === undefined ||
      existing.revokedAt !== null ||
      existing.expiresAt <= now ||
      existing.mailboxEmailAddress !== locked.normalizedEmailAddress
    ) {
      throw new ORPCError("NOT_FOUND", { message: "App password not found." });
    }

    const nextScope: ManagedImapCredentialScope =
      existing.scope === "read_write" &&
      resolveManagedImapRoleWriteCapability(locked.authorized.role)
        ? "read_write"
        : "read_only";

    const replacement = await insertManagedImapCredential(tx, {
      credentialSecret: runtime.credentialSecret,
      label: existing.label,
      mailboxEmailAddress: locked.normalizedEmailAddress,
      mailboxId: input.mailboxId,
      memberId,
      now,
      organizationId: locked.organizationId,
      scope: nextScope,
      userId: input.userId,
    });

    await tx
      .update(managedImapCredential)
      .set({
        replacedByCredentialId: replacement.credential.id,
        revokedAt: now,
        revokedByUserId: input.userId,
        revokedReason: "rotated",
      })
      .where(eq(managedImapCredential.id, existing.id));

    await tx
      .update(managedImapSession)
      .set({ revokedAt: now, revokedReason: "rotated" })
      .where(
        and(
          eq(managedImapSession.credentialId, existing.id),
          isNull(managedImapSession.revokedAt)
        )
      );

    await recordManagedImapAuditEvent(
      {
        actorUserId: input.userId,
        credentialId: existing.id,
        eventType: "credential_revoked",
        mailboxId: input.mailboxId,
        organizationId: locked.organizationId,
        outcome: "succeeded",
        reason: "rotated",
      },
      tx
    );
    await recordManagedImapAuditEvent(
      {
        actorUserId: input.userId,
        credentialId: replacement.credential.id,
        eventType: "credential_rotated",
        mailboxId: input.mailboxId,
        organizationId: locked.organizationId,
        outcome: "succeeded",
      },
      tx
    );
    return replacement;
  });
};

export const revokeManagedImapCredential = async (input: {
  credentialId: string;
  mailboxId: string;
  userId: string;
}): Promise<{ credentialId: string; revoked: true }> => {
  const { organizationId } = await getAuthorizedManagedMailbox(input);
  await db.transaction(async (tx) => {
    await lockOrganizationMailboxAccess(tx, organizationId, "shared");
    const [actor] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("key share");
    if (actor === undefined) {
      throw new ORPCError("NOT_FOUND", {
        message: "Managed mailbox not found.",
      });
    }
    const authorized = await getAuthorizedManagedMailbox(
      { mailboxId: input.mailboxId, userId: input.userId },
      tx
    );
    const [existing] = await tx
      .select({
        id: managedImapCredential.id,
        organizationId: managedImapCredential.organizationId,
        userId: managedImapCredential.userId,
      })
      .from(managedImapCredential)
      .where(
        and(
          eq(managedImapCredential.id, input.credentialId),
          eq(managedImapCredential.mailboxId, input.mailboxId),
          authorized.role === "manager"
            ? undefined
            : eq(managedImapCredential.userId, input.userId)
        )
      )
      .for("update");

    if (existing === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "App password not found." });
    }

    await revokeCredentialAndSessions(
      {
        credentialId: existing.id,
        mailboxId: input.mailboxId,
        organizationId: existing.organizationId,
        reason: "explicit_revoke",
        revokedByUserId: input.userId,
        userId: existing.userId,
      },
      new Date(),
      tx
    );
  });
  return { credentialId: input.credentialId, revoked: true };
};

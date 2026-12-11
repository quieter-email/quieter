import { ORPCError } from "@orpc/server";
import type { DatabaseExecutor } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import type { ManagedImapRevocationReason } from "@quieter/database/schema";
import {
  managedImapCredential,
  managedImapSession,
} from "@quieter/database/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { recordManagedImapAuditEvent } from "./audit";

export const revokeManagedImapCredentialsForUsers = async (
  input: {
    mailboxId: string;
    organizationId: string;
    reason: ManagedImapRevocationReason;
    revokedByUserId?: string | null;
    userIds: readonly string[];
  },
  database: DatabaseExecutor = db
): Promise<number> => {
  const uniqueUserIds = [...new Set(input.userIds)];
  if (uniqueUserIds.length === 0) {
    return 0;
  }

  const now = new Date();
  const revokedCredentials = await database
    .update(managedImapCredential)
    .set({
      revokedAt: now,
      revokedByUserId: input.revokedByUserId ?? null,
      revokedReason: input.reason,
    })
    .where(
      and(
        eq(managedImapCredential.mailboxId, input.mailboxId),
        inArray(managedImapCredential.userId, uniqueUserIds),
        isNull(managedImapCredential.revokedAt)
      )
    )
    .returning({
      id: managedImapCredential.id,
      userId: managedImapCredential.userId,
    });

  await database
    .update(managedImapSession)
    .set({
      revokedAt: now,
      revokedReason: input.reason,
    })
    .where(
      and(
        eq(managedImapSession.mailboxId, input.mailboxId),
        inArray(managedImapSession.userId, uniqueUserIds),
        isNull(managedImapSession.revokedAt)
      )
    );

  for (const credential of revokedCredentials) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Keep audit writes ordered within the caller's transaction.
    await recordManagedImapAuditEvent(
      {
        actorUserId: input.revokedByUserId ?? credential.userId,
        credentialId: credential.id,
        eventType: "credential_revoked",
        mailboxId: input.mailboxId,
        organizationId: input.organizationId,
        outcome: "succeeded",
        reason: input.reason,
      },
      database
    );
  }

  return revokedCredentials.length;
};

export const revokeLostManagedImapCredentialsForUsers = async (
  input: {
    mailboxIds?: readonly string[];
    organizationId: string;
    reason: ManagedImapRevocationReason;
    revokedByUserId?: string | null;
    userIds: readonly string[];
  },
  database: DatabaseExecutor = db
): Promise<number> => {
  const uniqueUserIds = [...new Set(input.userIds)];
  if (uniqueUserIds.length === 0) {
    return 0;
  }
  const uniqueMailboxIds =
    input.mailboxIds === undefined ? undefined : [...new Set(input.mailboxIds)];
  if (uniqueMailboxIds !== undefined && uniqueMailboxIds.length === 0) {
    return 0;
  }

  const candidates = await database
    .selectDistinct({
      mailboxId: managedImapCredential.mailboxId,
      userId: managedImapCredential.userId,
    })
    .from(managedImapCredential)
    .where(
      and(
        eq(managedImapCredential.organizationId, input.organizationId),
        inArray(managedImapCredential.userId, uniqueUserIds),
        uniqueMailboxIds === undefined
          ? undefined
          : inArray(managedImapCredential.mailboxId, uniqueMailboxIds),
        isNull(managedImapCredential.revokedAt)
      )
    );

  let revokedCount = 0;
  for (const candidate of candidates) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Check live access sequentially on the shared transaction.
    const stillAuthorized = await getAuthorizedManagedMailbox(
      { mailboxId: candidate.mailboxId, userId: candidate.userId },
      database
    )
      .then((authorized) => authorized.organizationId === input.organizationId)
      .catch((error: unknown) => {
        if (error instanceof ORPCError && error.code === "NOT_FOUND") {
          return false;
        }
        throw error;
      });

    if (!stillAuthorized) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Revoke lost credentials within the same transaction.
      revokedCount += await revokeManagedImapCredentialsForUsers(
        {
          mailboxId: candidate.mailboxId,
          organizationId: input.organizationId,
          reason: input.reason,
          revokedByUserId: input.revokedByUserId,
          userIds: [candidate.userId],
        },
        database
      );
    }
  }

  return revokedCount;
};

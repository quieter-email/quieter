import { randomUUID } from "node:crypto";

import { db } from "@quieter/database/client";
import type {
  ManagedImapAuditEventType,
  ManagedImapAuditOutcome,
  ManagedImapRevocationReason,
} from "@quieter/database/schema";
import { managedImapAuditEvent } from "@quieter/database/schema";

export type ManagedImapAuditReason =
  | ManagedImapRevocationReason
  | "billing_inactive"
  | "boot_disabled"
  | "credential_expired"
  | "credential_revoked"
  | "domain_unready"
  | "invalid_credentials"
  | "invalid_session"
  | "mailbox_disconnected"
  | "mailbox_wildcard_unsupported"
  | "scope_mismatch"
  | "session_expired"
  | "session_revoked"
  | "username_mismatch"
  | "write_not_permitted";

export type ManagedImapAuditInput = {
  actorUserId?: string | null;
  credentialId?: string | null;
  eventType: ManagedImapAuditEventType;
  mailboxId?: string | null;
  organizationId?: string | null;
  outcome: ManagedImapAuditOutcome;
  reason?: ManagedImapAuditReason | null;
  sessionId?: string | null;
};

export const recordManagedImapAuditEvent = async (
  input: ManagedImapAuditInput | ManagedImapAuditInput[],
  database: Pick<typeof db, "insert"> = db
): Promise<void> => {
  const events = Array.isArray(input) ? input : [input];
  // Bound SQL parameters for organization-wide revocations.
  const batchSize = 1000;
  for (let offset = 0; offset < events.length; offset += batchSize) {
    const rows = events.slice(offset, offset + batchSize).map((event) => ({
      ...event,
      id: randomUUID(),
    }));
    // oxlint-disable-next-line eslint/no-await-in-loop -- All batches share the caller's transaction.
    await database.insert(managedImapAuditEvent).values(rows);
  }
};

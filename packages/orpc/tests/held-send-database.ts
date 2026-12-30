import {
  billingAccountSettings,
  inboundMailPause,
  member,
  organization,
  organizationMailSendIdempotency,
} from "@quieter/database/schema";

import { createTableStatements } from "./table-fixtures";

export const heldSendSchema = `
      ${createTableStatements([billingAccountSettings, inboundMailPause, member, organization, organizationMailSendIdempotency])}
      CREATE TABLE "user" (id text PRIMARY KEY);
      CREATE TABLE mailbox (id text PRIMARY KEY);
      CREATE TABLE "scheduledMailSend" (
        "createdAt" timestamptz NOT NULL,
        "deliveryKind" text NOT NULL DEFAULT 'scheduled',
        "draftRemovedAt" timestamptz,
        "errorMessage" text,
        id text PRIMARY KEY,
        "leaseToken" text,
        "leaseUntil" timestamptz,
        "mailboxId" text NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
        "nextWakeAt" timestamptz,
        "payloadRetiredAt" timestamptz,
        "rawObjectBucket" text NOT NULL,
        "rawObjectKey" text NOT NULL,
        "rawObjectProvider" text NOT NULL,
        "replySourceMessageId" text,
        "requestHash" text NOT NULL,
        "restoredDraftId" text,
        "sendAt" timestamptz NOT NULL,
        "sendOperationId" text NOT NULL,
        "sentAt" timestamptz,
        "sentMessageId" text,
        "sourceDraftId" text,
        "sourceLocalId" text NOT NULL,
        status text NOT NULL,
        subject text NOT NULL,
        "timeZone" text NOT NULL,
        "to" text NOT NULL,
        "updatedAt" timestamptz NOT NULL,
        "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        CONSTRAINT scheduled_mail_send_operation_unique
          UNIQUE ("mailboxId", "userId", "sendOperationId"),
        CONSTRAINT scheduled_mail_send_status_check CHECK
          (status IN ('preparing', 'scheduled', 'sending', 'sent', 'failed', 'uncertain', 'cancelled')),
        CONSTRAINT scheduled_mail_send_delivery_kind_check CHECK
          ("deliveryKind" IN ('scheduled', 'undo'))
      );
      CREATE UNIQUE INDEX scheduled_mail_send_source_local_unique
        ON "scheduledMailSend" ("mailboxId", "sourceLocalId")
        WHERE status IN ('preparing', 'scheduled', 'sending', 'failed', 'uncertain');
      CREATE UNIQUE INDEX scheduled_mail_send_source_draft_unique
        ON "scheduledMailSend" ("mailboxId", "sourceDraftId")
        WHERE status IN ('preparing', 'scheduled', 'sending', 'failed', 'uncertain');
      CREATE TABLE "scheduledMailSendAbandonment" (
        "createdAt" timestamptz NOT NULL,
        "mailboxId" text NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
        "sendOperationId" text NOT NULL,
        "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        PRIMARY KEY ("mailboxId", "userId", "sendOperationId")
      );
      CREATE TABLE "rateLimitBucket" (
        key text PRIMARY KEY,
        count integer NOT NULL,
        "windowStart" timestamp NOT NULL,
        "expiresAt" timestamp NOT NULL
      );
      CREATE TABLE "gmailComposeOperation" (
        "acceptedAt" timestamp,
        "createdAt" timestamp NOT NULL,
        "draftId" text,
        "followUpReminder" jsonb,
        id text PRIMARY KEY,
        kind text NOT NULL,
        "mailboxId" text NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
        "messageHeaderId" text NOT NULL,
        "operationKey" text NOT NULL,
        "requestHash" text NOT NULL,
        response jsonb,
        status text NOT NULL,
        "updatedAt" timestamp NOT NULL,
        CONSTRAINT gmail_compose_operation_mailbox_key_unique
          UNIQUE ("mailboxId", "operationKey")
      );
      CREATE UNIQUE INDEX gmail_compose_operation_active_draft_send_unique
        ON "gmailComposeOperation" ("mailboxId", "draftId")
        WHERE kind = 'send' AND status IN ('submitting', 'unknown', 'accepted');
      CREATE TABLE "managedMailMessage" (
        id text PRIMARY KEY,
        "mailboxId" text NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
        "providerMessageId" text,
        "mailboxState" text
      );
      INSERT INTO "user" VALUES ('owner'), ('other-user');
      INSERT INTO mailbox VALUES ('mailbox'), ('other-mailbox');
    `;

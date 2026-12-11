CREATE TYPE "managed_imap_folder_name" AS ENUM('INBOX', 'Sent', 'Archive', 'Spam', 'Trash', 'Drafts');--> statement-breakpoint
CREATE TABLE "managedImapAuditEvent" (
	"actorUserId" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"credentialId" text,
	"eventType" text NOT NULL,
	"id" text PRIMARY KEY,
	"mailboxId" text,
	"organizationId" text,
	"outcome" text NOT NULL,
	"reason" text,
	"sessionId" text,
	CONSTRAINT "managed_imap_audit_outcome_check" CHECK ("outcome" in ('denied', 'failed', 'succeeded'))
);
--> statement-breakpoint
CREATE TABLE "managedImapCredential" (
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY,
	"label" text NOT NULL,
	"lastUsedAt" timestamp with time zone,
	"lookupId" text NOT NULL CONSTRAINT "managed_imap_credential_lookup_id_unique" UNIQUE,
	"mailboxEmailAddress" text NOT NULL,
	"mailboxId" text NOT NULL,
	"memberId" text NOT NULL,
	"organizationId" text NOT NULL,
	"replacedByCredentialId" text,
	"revokedAt" timestamp with time zone,
	"revokedByUserId" text,
	"revokedReason" text,
	"scope" text DEFAULT 'read_only' NOT NULL,
	"secretVerifier" text NOT NULL,
	"userId" text NOT NULL,
	CONSTRAINT "managed_imap_credential_scope_check" CHECK ("scope" in ('read_only', 'read_write')),
	CONSTRAINT "managed_imap_credential_expiry_check" CHECK ("expiresAt" > "createdAt")
);
--> statement-breakpoint
CREATE TABLE "managedImapEntry" (
	"answered" boolean DEFAULT false NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"flagged" boolean DEFAULT false NOT NULL,
	"folder" "managed_imap_folder_name",
	"mailboxId" text,
	"messageId" text NOT NULL CONSTRAINT "managed_imap_entry_message_unique" UNIQUE,
	"uid" bigint,
	CONSTRAINT "managedImapEntry_pkey" PRIMARY KEY("mailboxId","folder","uid"),
	CONSTRAINT "managed_imap_entry_uid_check" CHECK ("uid" between 1 and 4294967295)
);
--> statement-breakpoint
CREATE TABLE "managedImapFolder" (
	"mailboxId" text,
	"name" "managed_imap_folder_name",
	"nextUid" bigint DEFAULT 1 NOT NULL,
	"uidValidity" bigserial,
	CONSTRAINT "managedImapFolder_pkey" PRIMARY KEY("mailboxId","name"),
	CONSTRAINT "managed_imap_folder_next_uid_check" CHECK ("nextUid" between 1 and 4294967295),
	CONSTRAINT "managed_imap_folder_uid_validity_check" CHECK ("uidValidity" between 1 and 4294967295)
);
--> statement-breakpoint
CREATE TABLE "managedImapSession" (
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"credentialId" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY,
	"lastUsedAt" timestamp with time zone,
	"lookupId" text NOT NULL CONSTRAINT "managed_imap_session_lookup_id_unique" UNIQUE,
	"mailboxEmailAddress" text NOT NULL,
	"mailboxId" text NOT NULL,
	"organizationId" text NOT NULL,
	"revokedAt" timestamp with time zone,
	"revokedReason" text,
	"scope" text NOT NULL,
	"tokenVerifier" text NOT NULL,
	"userId" text NOT NULL,
	CONSTRAINT "managed_imap_session_scope_check" CHECK ("scope" in ('read_only', 'read_write')),
	CONSTRAINT "managed_imap_session_expiry_check" CHECK ("expiresAt" > "createdAt")
);
--> statement-breakpoint
CREATE TABLE "managedImapSubscription" (
	"folder" "managed_imap_folder_name",
	"mailboxId" text,
	"subscribed" boolean NOT NULL,
	"userId" text,
	CONSTRAINT "managedImapSubscription_pkey" PRIMARY KEY("mailboxId","userId","folder")
);
--> statement-breakpoint
CREATE TABLE "managedMailboxImapSettings" (
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"mailboxId" text PRIMARY KEY,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedByUserId" text
);
--> statement-breakpoint
CREATE INDEX "managed_imap_audit_mailbox_created_idx" ON "managedImapAuditEvent" ("mailboxId","createdAt");--> statement-breakpoint
CREATE INDEX "managed_imap_audit_actor_created_idx" ON "managedImapAuditEvent" ("actorUserId","createdAt");--> statement-breakpoint
CREATE INDEX "managed_imap_audit_credential_created_idx" ON "managedImapAuditEvent" ("credentialId","createdAt");--> statement-breakpoint
CREATE INDEX "managed_imap_credential_mailbox_user_idx" ON "managedImapCredential" ("mailboxId","userId");--> statement-breakpoint
CREATE INDEX "managed_imap_credential_member_id_idx" ON "managedImapCredential" ("memberId");--> statement-breakpoint
CREATE INDEX "managed_imap_credential_org_user_idx" ON "managedImapCredential" ("organizationId","userId");--> statement-breakpoint
CREATE INDEX "managed_imap_credential_expires_at_idx" ON "managedImapCredential" ("expiresAt");--> statement-breakpoint
CREATE INDEX "managed_imap_session_credential_id_idx" ON "managedImapSession" ("credentialId");--> statement-breakpoint
CREATE INDEX "managed_imap_session_mailbox_user_idx" ON "managedImapSession" ("mailboxId","userId");--> statement-breakpoint
CREATE INDEX "managed_imap_session_expires_at_idx" ON "managedImapSession" ("expiresAt");--> statement-breakpoint
ALTER TABLE "managedImapAuditEvent" ADD CONSTRAINT "managedImapAuditEvent_actorUserId_user_id_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "managedImapAuditEvent" ADD CONSTRAINT "managedImapAuditEvent_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "managedImapAuditEvent" ADD CONSTRAINT "managedImapAuditEvent_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "managedImapCredential" ADD CONSTRAINT "managedImapCredential_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapCredential" ADD CONSTRAINT "managedImapCredential_memberId_member_id_fkey" FOREIGN KEY ("memberId") REFERENCES "member"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapCredential" ADD CONSTRAINT "managedImapCredential_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapCredential" ADD CONSTRAINT "managedImapCredential_revokedByUserId_user_id_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "managedImapCredential" ADD CONSTRAINT "managedImapCredential_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapEntry" ADD CONSTRAINT "managedImapEntry_messageId_managedMailMessage_id_fkey" FOREIGN KEY ("messageId") REFERENCES "managedMailMessage"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapEntry" ADD CONSTRAINT "managedImapEntry_6n3itwc3LIum_fkey" FOREIGN KEY ("mailboxId","folder") REFERENCES "managedImapFolder"("mailboxId","name") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapFolder" ADD CONSTRAINT "managedImapFolder_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSession" ADD CONSTRAINT "managedImapSession_credentialId_managedImapCredential_id_fkey" FOREIGN KEY ("credentialId") REFERENCES "managedImapCredential"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSession" ADD CONSTRAINT "managedImapSession_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSession" ADD CONSTRAINT "managedImapSession_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSession" ADD CONSTRAINT "managedImapSession_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSubscription" ADD CONSTRAINT "managedImapSubscription_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedImapSubscription" ADD CONSTRAINT "managedImapSubscription_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedMailboxImapSettings" ADD CONSTRAINT "managedMailboxImapSettings_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "managedMailboxImapSettings" ADD CONSTRAINT "managedMailboxImapSettings_updatedByUserId_user_id_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "user"("id") ON DELETE SET NULL;
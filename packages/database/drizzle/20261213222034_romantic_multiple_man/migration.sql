CREATE TABLE "agentCredential" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"userId" text NOT NULL,
	"memberId" text,
	"name" text NOT NULL,
	"keyHash" text NOT NULL UNIQUE,
	"domainIds" jsonb NOT NULL,
	"canSend" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp NOT NULL,
	"revokedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE "agentInbox" (
	"id" text PRIMARY KEY,
	"mailboxId" text UNIQUE,
	"credentialId" text NOT NULL,
	"organizationId" text NOT NULL,
	"emailAddress" text NOT NULL UNIQUE,
	"domainId" text,
	"createdAt" timestamp NOT NULL,
	"expiresAt" timestamp,
	"retiredAt" timestamp,
	"operationId" text NOT NULL,
	"requestHash" text NOT NULL,
	CONSTRAINT "agent_inbox_operation_unique" UNIQUE("credentialId","operationId")
);
--> statement-breakpoint
CREATE TABLE "agentWebhook" (
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL UNIQUE,
	"credentialId" text NOT NULL,
	"encryptedEndpoint" text NOT NULL,
	"createdAt" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agentWebhookDelivery" (
	"id" text PRIMARY KEY,
	"webhookId" text NOT NULL,
	"messageId" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"dueAt" timestamp NOT NULL,
	CONSTRAINT "agent_webhook_delivery_unique" UNIQUE("webhookId","messageId")
);
--> statement-breakpoint
CREATE INDEX "agent_credential_owner_idx" ON "agentCredential" ("organizationId","userId");--> statement-breakpoint
CREATE INDEX "agent_credential_member_idx" ON "agentCredential" ("memberId");--> statement-breakpoint
CREATE INDEX "agent_inbox_org_created_idx" ON "agentInbox" ("organizationId","createdAt");--> statement-breakpoint
CREATE INDEX "agent_webhook_delivery_due_idx" ON "agentWebhookDelivery" ("dueAt");--> statement-breakpoint
CREATE INDEX "agent_webhook_delivery_message_idx" ON "agentWebhookDelivery" ("messageId");--> statement-breakpoint
ALTER TABLE "agentCredential" ADD CONSTRAINT "agentCredential_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agentCredential" ADD CONSTRAINT "agentCredential_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agentCredential" ADD CONSTRAINT "agentCredential_memberId_member_id_fkey" FOREIGN KEY ("memberId") REFERENCES "member"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "agentInbox" ADD CONSTRAINT "agentInbox_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "agentWebhook" ADD CONSTRAINT "agentWebhook_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agentWebhook" ADD CONSTRAINT "agentWebhook_credentialId_agentCredential_id_fkey" FOREIGN KEY ("credentialId") REFERENCES "agentCredential"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agentWebhookDelivery" ADD CONSTRAINT "agentWebhookDelivery_webhookId_agentWebhook_id_fkey" FOREIGN KEY ("webhookId") REFERENCES "agentWebhook"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agentWebhookDelivery" ADD CONSTRAINT "agentWebhookDelivery_messageId_managedMailMessage_id_fkey" FOREIGN KEY ("messageId") REFERENCES "managedMailMessage"("id") ON DELETE CASCADE;
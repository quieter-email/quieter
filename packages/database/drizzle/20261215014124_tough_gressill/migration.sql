CREATE TABLE "mcpEventDelivery" (
	"attempts" integer DEFAULT 0 NOT NULL,
	"dueAt" timestamp NOT NULL,
	"id" text PRIMARY KEY,
	"messageId" text NOT NULL,
	"receivedAt" timestamp NOT NULL,
	"subscriptionId" text NOT NULL,
	"threadId" text NOT NULL,
	CONSTRAINT "mcp_event_message_unique" UNIQUE("subscriptionId","messageId")
);
--> statement-breakpoint
CREATE TABLE "mcpEventSubscription" (
	"consentId" text NOT NULL,
	"createdAt" timestamp NOT NULL,
	"encryptedEndpoint" text NOT NULL,
	"expiresAt" timestamp,
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"verifiedAt" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gmailMessageWork" ADD COLUMN "newMailProcessedAt" timestamp;--> statement-breakpoint
CREATE INDEX "mcp_event_head_idx" ON "mcpEventDelivery" ("subscriptionId","attempts" DESC NULLS LAST,"dueAt","id");--> statement-breakpoint
CREATE INDEX "mcp_event_consent_idx" ON "mcpEventSubscription" ("consentId");--> statement-breakpoint
CREATE INDEX "mcp_event_mailbox_idx" ON "mcpEventSubscription" ("mailboxId");--> statement-breakpoint
CREATE INDEX "mcp_event_expiry_idx" ON "mcpEventSubscription" ("expiresAt");--> statement-breakpoint
ALTER TABLE "mcpEventDelivery" ADD CONSTRAINT "mcpEventDelivery_subscriptionId_mcpEventSubscription_id_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "mcpEventSubscription"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcpEventSubscription" ADD CONSTRAINT "mcpEventSubscription_consentId_oauthConsent_id_fkey" FOREIGN KEY ("consentId") REFERENCES "oauthConsent"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcpEventSubscription" ADD CONSTRAINT "mcpEventSubscription_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;
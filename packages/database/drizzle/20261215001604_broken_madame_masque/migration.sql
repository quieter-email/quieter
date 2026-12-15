CREATE TABLE "mailWebhook" (
	"createdAt" timestamp NOT NULL,
	"encryptedUrl" text NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"fields" jsonb NOT NULL,
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"provider" text NOT NULL,
	"userId" text NOT NULL,
	CONSTRAINT "mail_webhook_destination" UNIQUE("mailboxId","provider"),
	CONSTRAINT "mail_webhook_provider_check" CHECK ("provider" in ('slack', 'discord'))
);
--> statement-breakpoint
CREATE TABLE "mailWebhookDelivery" (
	"attempts" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp NOT NULL,
	"dueAt" timestamp,
	"messageId" text,
	"webhookId" text,
	CONSTRAINT "mailWebhookDelivery_pkey" PRIMARY KEY("webhookId","messageId")
);
--> statement-breakpoint
CREATE INDEX "mail_webhook_user_idx" ON "mailWebhook" ("userId");--> statement-breakpoint
CREATE INDEX "mail_webhook_pending_idx" ON "mailWebhookDelivery" ("webhookId","dueAt") WHERE "dueAt" is not null;--> statement-breakpoint
CREATE INDEX "mail_webhook_retention_idx" ON "mailWebhookDelivery" ("createdAt");--> statement-breakpoint
ALTER TABLE "mailWebhook" ADD CONSTRAINT "mailWebhook_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailWebhook" ADD CONSTRAINT "mailWebhook_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailWebhookDelivery" ADD CONSTRAINT "mailWebhookDelivery_webhookId_mailWebhook_id_fkey" FOREIGN KEY ("webhookId") REFERENCES "mailWebhook"("id") ON DELETE CASCADE;
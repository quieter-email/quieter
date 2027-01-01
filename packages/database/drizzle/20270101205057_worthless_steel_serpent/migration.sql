CREATE TABLE "gmailSenderRule" (
	"action" text NOT NULL,
	"createdAt" timestamp NOT NULL,
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"ownerUserId" text NOT NULL,
	"sender" text NOT NULL,
	CONSTRAINT "gmail_sender_rule_mailbox_sender_unique" UNIQUE("mailboxId","sender"),
	CONSTRAINT "gmail_sender_rule_action_check" CHECK ("action" in ('spam', 'trash'))
);
--> statement-breakpoint
ALTER TABLE "gmailMessageWork" ADD COLUMN "senderRuleAppliedAt" timestamp;--> statement-breakpoint
ALTER TABLE "gmailSenderRule" ADD CONSTRAINT "gmailSenderRule_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "gmailSenderRule" ADD CONSTRAINT "gmailSenderRule_ownerUserId_user_id_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "user"("id") ON DELETE CASCADE;
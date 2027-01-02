CREATE TABLE "gmailRuleRun" (
	"completedAt" timestamp,
	"error" text,
	"forwardOperationId" text,
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"messageId" text NOT NULL,
	"nextAction" integer DEFAULT 0 NOT NULL,
	"revision" text NOT NULL,
	"ruleId" text NOT NULL,
	"updatedAt" timestamp NOT NULL,
	CONSTRAINT "gmail_rule_run_revision_unique" UNIQUE("mailboxId","messageId","ruleId","revision")
);
--> statement-breakpoint
CREATE INDEX "gmail_rule_run_failures_idx" ON "gmailRuleRun" ("mailboxId","updatedAt") WHERE "error" is not null;--> statement-breakpoint
ALTER TABLE "gmailRuleRun" ADD CONSTRAINT "gmailRuleRun_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "gmailRuleRun" ADD CONSTRAINT "gmailRuleRun_ruleId_managedMailRule_id_fkey" FOREIGN KEY ("ruleId") REFERENCES "managedMailRule"("id") ON DELETE CASCADE;
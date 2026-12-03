CREATE TABLE "mailboxQuickAction" (
	"activatedAt" timestamp NOT NULL,
	"activeRevisionId" text NOT NULL,
	"createdAt" timestamp NOT NULL,
	"enabled" boolean NOT NULL,
	"id" text PRIMARY KEY,
	"instructionValidated" boolean DEFAULT true NOT NULL,
	"instructionVersion" integer DEFAULT 1 NOT NULL,
	"mailboxId" text NOT NULL,
	"memberId" text,
	"semanticRestriction" text DEFAULT '' NOT NULL,
	"title" text,
	"titleInstruction" text,
	"titleLeaseUntil" timestamp,
	"titlePending" boolean DEFAULT true NOT NULL,
	"updatedAt" timestamp NOT NULL,
	"userId" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mailboxAgentRun" ADD COLUMN "actionId" text;--> statement-breakpoint
CREATE INDEX "mailbox_quick_action_owner_idx" ON "mailboxQuickAction" ("mailboxId","userId");--> statement-breakpoint
CREATE INDEX "mailbox_quick_action_member_idx" ON "mailboxQuickAction" ("memberId");--> statement-breakpoint
CREATE INDEX "mailbox_quick_action_revision_idx" ON "mailboxQuickAction" ("activeRevisionId");--> statement-breakpoint
CREATE INDEX "mailbox_quick_action_user_idx" ON "mailboxQuickAction" ("userId");--> statement-breakpoint
ALTER TABLE "mailboxQuickAction" ADD CONSTRAINT "mailboxQuickAction_fwjaCBItFLxj_fkey" FOREIGN KEY ("activeRevisionId") REFERENCES "mailboxAgentRevision"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailboxQuickAction" ADD CONSTRAINT "mailboxQuickAction_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailboxQuickAction" ADD CONSTRAINT "mailboxQuickAction_memberId_member_id_fkey" FOREIGN KEY ("memberId") REFERENCES "member"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailboxQuickAction" ADD CONSTRAINT "mailboxQuickAction_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;
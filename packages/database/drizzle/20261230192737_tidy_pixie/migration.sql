CREATE TABLE "mailHistoryRun" (
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"userId" text NOT NULL,
	"organizationId" text NOT NULL,
	"billingUserId" text,
	"periodStart" timestamp,
	"startedAt" timestamp NOT NULL,
	"cutoff" timestamp NOT NULL,
	"truncated" boolean NOT NULL,
	"days" integer NOT NULL,
	"features" jsonb NOT NULL,
	"maxMicroCents" bigint NOT NULL,
	"state" text NOT NULL,
	"items" jsonb NOT NULL,
	"count" integer NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"leaseToken" text,
	"leaseExpiresAt" timestamp,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "mail_history_limits_check" CHECK ("days" in (7,30,90) and "maxMicroCents" > 0 and "count" between 1 and 10000 and "processed" between 0 and "count")
);
--> statement-breakpoint
ALTER TABLE "aiCreditReservation" ADD COLUMN "mailboxId" text;--> statement-breakpoint
ALTER TABLE "aiCreditReservation" ADD COLUMN "mailHistoryRunId" text;--> statement-breakpoint
ALTER TABLE "gmailAutoLabelEvent" ADD COLUMN "mailHistoryRunId" text;--> statement-breakpoint
ALTER TABLE "semanticIndexRequest" ADD COLUMN "mailLiveSince" timestamp;--> statement-breakpoint
CREATE INDEX "ai_credit_history_usage_idx" ON "aiCreditReservation" ("organizationId","createdAt") WHERE "mailHistoryRunId" is not null;--> statement-breakpoint
CREATE INDEX "mail_history_mailbox_idx" ON "mailHistoryRun" ("mailboxId","startedAt");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_history_active_idx" ON "mailHistoryRun" ("mailboxId") WHERE "state" not in ('done','stopped');--> statement-breakpoint
ALTER TABLE "mailHistoryRun" ADD CONSTRAINT "mailHistoryRun_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailHistoryRun" ADD CONSTRAINT "mailHistoryRun_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailHistoryRun" ADD CONSTRAINT "mailHistoryRun_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;
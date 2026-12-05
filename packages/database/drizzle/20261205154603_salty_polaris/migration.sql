CREATE TABLE "bulkMailBatch" (
	"jobId" text,
	"sequence" integer,
	"targets" jsonb NOT NULL,
	CONSTRAINT "bulkMailBatch_pkey" PRIMARY KEY("jobId","sequence")
);
--> statement-breakpoint
CREATE TABLE "bulkMailJob" (
	"action" jsonb NOT NULL,
	"autoStart" boolean NOT NULL,
	"autoStartLimit" integer,
	"batchCount" integer DEFAULT 0 NOT NULL,
	"changed" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp NOT NULL,
	"cursor" text,
	"emailAddress" text NOT NULL,
	"error" text,
	"failed" integer DEFAULT 0 NOT NULL,
	"gmailHistoryId" text,
	"id" text PRIMARY KEY,
	"inFlight" boolean DEFAULT false NOT NULL,
	"leaseId" text,
	"leasedUntil" timestamp,
	"mailboxId" text NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	"mcpClientId" text,
	"mcpConsentId" text,
	"nextBatch" integer DEFAULT 0 NOT NULL,
	"nextRunAt" timestamp NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"provider" text NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"scope" jsonb NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"uncertain" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp NOT NULL,
	"userId" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "bulk_mail_batch_targets_idx" ON "bulkMailBatch" USING gin ("targets");--> statement-breakpoint
CREATE INDEX "bulk_mail_job_mailbox_created_idx" ON "bulkMailJob" ("mailboxId","userId","createdAt");--> statement-breakpoint
CREATE INDEX "bulk_mail_job_next_run_idx" ON "bulkMailJob" ("nextRunAt","mailboxId") WHERE "status" in ('preparing', 'queued', 'running', 'stopping');--> statement-breakpoint
ALTER TABLE "bulkMailBatch" ADD CONSTRAINT "bulkMailBatch_jobId_bulkMailJob_id_fkey" FOREIGN KEY ("jobId") REFERENCES "bulkMailJob"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bulkMailJob" ADD CONSTRAINT "bulkMailJob_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bulkMailJob" ADD CONSTRAINT "bulkMailJob_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;
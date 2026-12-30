CREATE TABLE "accountDeadline" (
	"attempts" integer DEFAULT 0 NOT NULL,
	"dueAt" timestamp NOT NULL,
	"kind" text,
	"subjectId" text,
	CONSTRAINT "accountDeadline_pkey" PRIMARY KEY("kind","subjectId")
);
--> statement-breakpoint
CREATE INDEX "account_deadline_due_at_idx" ON "accountDeadline" ("dueAt");
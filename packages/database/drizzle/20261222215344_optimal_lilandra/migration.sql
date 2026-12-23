CREATE TABLE "personalGmailReconciliation" (
	"mailboxId" text,
	"operationId" text,
	"kind" text,
	"receiptUpdatedAt" timestamp,
	"outcome" text NOT NULL,
	"reviewedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"workflowRunId" text NOT NULL,
	CONSTRAINT "personalGmailReconciliation_pkey" PRIMARY KEY("mailboxId","kind","operationId","receiptUpdatedAt"),
	CONSTRAINT "personal_gmail_reconciliation_outcome" CHECK ("outcome" in ('applied', 'not-applied'))
);
--> statement-breakpoint
ALTER TABLE "personalGmailReconciliation" ADD CONSTRAINT "personalGmailReconciliation_dxZwkbWONMwj_fkey" FOREIGN KEY ("mailboxId") REFERENCES "gmailCredential"("mailboxId") ON DELETE CASCADE;
CREATE TABLE "personalGmailAdmission" (
	"id" text PRIMARY KEY,
	"mailboxId" text NOT NULL,
	"epoch" integer NOT NULL,
	"source" text NOT NULL,
	"startedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personalGmailOwnership" (
	"mailboxId" text PRIMARY KEY,
	"googleSubject" text NOT NULL UNIQUE,
	"owner" text DEFAULT 'production' NOT NULL,
	"epoch" integer DEFAULT 0 NOT NULL,
	"buildId" text,
	"target" text,
	"targetBuildId" text,
	"requestId" text,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "personal_gmail_owner_check" CHECK (("owner" = 'production' and "buildId" is null) or ("owner" = 'staging' and "buildId" is not null)),
	CONSTRAINT "personal_gmail_target_check" CHECK (("target" is null and "targetBuildId" is null) or ("target" is not null and (("target" = 'production' and "targetBuildId" is null) or ("target" = 'staging' and "targetBuildId" is not null))))
);
--> statement-breakpoint
CREATE INDEX "personal_gmail_admission_mailbox_idx" ON "personalGmailAdmission" ("mailboxId");--> statement-breakpoint
ALTER TABLE "personalGmailAdmission" ADD CONSTRAINT "personalGmailAdmission_k23rjFbNI0Z5_fkey" FOREIGN KEY ("mailboxId") REFERENCES "personalGmailOwnership"("mailboxId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "personalGmailOwnership" ADD CONSTRAINT "personalGmailOwnership_mailboxId_gmailCredential_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "gmailCredential"("mailboxId") ON DELETE CASCADE;
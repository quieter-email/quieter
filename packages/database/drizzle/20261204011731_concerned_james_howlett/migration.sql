CREATE TABLE "organizationMailboxPreferences" (
	"autoLabelEnabled" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp NOT NULL,
	"includeApiSentMessages" boolean DEFAULT false NOT NULL,
	"organizationId" text PRIMARY KEY,
	"updatedAt" timestamp NOT NULL,
	"verificationCodeExtraction" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mailbox" ADD COLUMN "includeApiSentMessagesOverride" boolean;--> statement-breakpoint
ALTER TABLE "mailboxAutomationSettings" ADD COLUMN "autoLabelOverride" boolean;--> statement-breakpoint
ALTER TABLE "mailboxAutomationSettings" ADD COLUMN "verificationCodeExtractionOverride" boolean;--> statement-breakpoint
ALTER TABLE "organizationMailboxPreferences" ADD CONSTRAINT "organizationMailboxPreferences_UvHNm040pFI6_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;
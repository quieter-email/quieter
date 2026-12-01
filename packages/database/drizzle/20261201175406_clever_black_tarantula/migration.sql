-- quieter:contract
CREATE TABLE "waitlistAccessNotice" (
	"approvedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"approvedByName" text NOT NULL,
	"approvedByReference" text NOT NULL,
	"email" text PRIMARY KEY,
	"recordedSentAt" timestamp with time zone,
	"signupEmail" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "deletionCleanupStartedAt" timestamp;--> statement-breakpoint
ALTER TABLE "gmailOAuthState" ADD COLUMN "capability" text;--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "watchRetryAt" timestamp;--> statement-breakpoint
ALTER TABLE "mailReminder" ADD COLUMN "evaluationVersion" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "mailReminderJob" ADD COLUMN "evaluationFingerprint" text;--> statement-breakpoint
ALTER TABLE "mailReminderPreference" ADD COLUMN "automaticEnabledAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mailReminderPreference" ADD COLUMN "suggestionsOptedIn" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mailboxAutomationSettings" ADD COLUMN "verificationCodeExtraction" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "managedMailMessage" ADD COLUMN "renderedBodyText" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "billingOwnerChangedAt" timestamp;--> statement-breakpoint
ALTER TABLE "organizationApiMailMessage" ADD COLUMN "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "semanticIndexRequest" ADD COLUMN "preparationPayer" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "termsAcceptedVersion" text;--> statement-breakpoint
ALTER TABLE "waitlistSettingRevision" ADD COLUMN "actorName" text;--> statement-breakpoint
ALTER TABLE "waitlistSettingRevision" ADD COLUMN "actorReference" text;--> statement-breakpoint
ALTER TABLE "mailbox" ALTER COLUMN "organizationId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "aiMemoryScopeConfig" ALTER COLUMN "activeLearningEnabled" SET DEFAULT false;--> statement-breakpoint
CREATE INDEX "mail_reminder_job_evaluation_fingerprint_idx" ON "mailReminderJob" ("reminderId","evaluationFingerprint") WHERE "evaluationFingerprint" is not null;--> statement-breakpoint
CREATE INDEX "organization_mail_send_transactional_provider_idx" ON "organizationMailSendIdempotency" ("organizationId",("response"->>'messageId')) WHERE "snapshot"->>'kind' = 'api' and "status" in ('accepted', 'completed');--> statement-breakpoint
CREATE INDEX "organization_mail_usage_event_inbound_provider_idx" ON "organizationMailUsageEvent" ("providerMessageId") WHERE "direction" = 'inbound';--> statement-breakpoint
CREATE INDEX "waitlist_signup_canonical_email_idx" ON "waitlistSignup" (lower("email" collate "C"),"createdAt","email");--> statement-breakpoint
ALTER TABLE "waitlistAccessNotice" ADD CONSTRAINT "waitlistAccessNotice_signupEmail_waitlistSignup_email_fkey" FOREIGN KEY ("signupEmail") REFERENCES "waitlistSignup"("email") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailReminderSuggestion" DROP CONSTRAINT "mail_reminder_suggestion_status_check", ADD CONSTRAINT "mail_reminder_suggestion_status_check" CHECK ("status" in ('pending', 'deferred', 'none', 'suggested', 'accepted', 'dismissed'));
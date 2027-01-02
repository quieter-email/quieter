ALTER TABLE "managedMailMessage" ADD COLUMN "senderRuleAppliedAt" timestamp;--> statement-breakpoint
ALTER TABLE "gmailSenderRule" ALTER COLUMN "ownerUserId" DROP NOT NULL;
ALTER TABLE "gmailRuleRun" ADD COLUMN "backfillId" text;--> statement-breakpoint
ALTER TABLE "managedMailRule" ADD COLUMN "effectActiveAt" timestamp;
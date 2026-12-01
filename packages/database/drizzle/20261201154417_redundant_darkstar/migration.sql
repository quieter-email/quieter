-- quieter:contract
ALTER TABLE "semanticIndexRequest" ADD COLUMN "mailBackfillMessageIds" text[];--> statement-breakpoint
ALTER TABLE "semanticIndexRequest" ADD COLUMN "mailBackfillStartedAt" timestamp;
--> statement-breakpoint
UPDATE "semanticIndexRequest"
SET "mailBackfillStartedAt" = date_trunc('milliseconds', least("requestedAt", "mailImportRequestedAt"))
WHERE "kind" = 'mail' AND "mailBackfillStartedAt" IS NULL;

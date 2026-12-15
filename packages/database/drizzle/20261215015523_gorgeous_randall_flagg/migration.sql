ALTER TABLE "mcpEventDelivery" ADD COLUMN "queuedAt" timestamp;--> statement-breakpoint
ALTER TABLE "mcpEventSubscription" ADD COLUMN "lastFailureAt" timestamp;
ALTER TABLE "agentCredential" ADD COLUMN "expiresAt" timestamp;--> statement-breakpoint
ALTER TABLE "agentCredential" ADD COLUMN "allowPlatform" boolean;
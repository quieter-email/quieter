-- quieter:contract
-- Existing keys have no operation ID and retain their original secret hash.
ALTER TABLE "agentCredential" ADD COLUMN "operationId" text;--> statement-breakpoint
ALTER TABLE "agentCredential" ADD COLUMN "requestHash" text;--> statement-breakpoint
ALTER TABLE "agentCredential" ALTER COLUMN "keyHash" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_credential_operation_unique" ON "agentCredential" ("organizationId","userId","operationId");
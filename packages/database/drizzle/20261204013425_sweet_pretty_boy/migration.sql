CREATE TABLE "managementReadAuditEvent" (
	"actorUserId" text NOT NULL,
	"connectionId" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"credentialId" text NOT NULL,
	"id" text PRIMARY KEY,
	"mailboxId" text,
	"operation" text NOT NULL,
	"organizationId" text,
	"outcome" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "management_read_audit_actor_created_idx" ON "managementReadAuditEvent" ("actorUserId","createdAt");--> statement-breakpoint
ALTER TABLE "managementReadAuditEvent" ADD CONSTRAINT "managementReadAuditEvent_actorUserId_user_id_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE CASCADE;
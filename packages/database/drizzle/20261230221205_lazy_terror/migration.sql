CREATE TABLE "unpaidIncomingMail" (
	"costMicroCents" bigint NOT NULL,
	"subjectId" text PRIMARY KEY
);
--> statement-breakpoint
CREATE INDEX "organization_billing_owner_idx" ON "organization" ("billingOwnerUserId");
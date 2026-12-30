CREATE TABLE "inboundMailPause" (
	"finalNoticeSentAt" timestamp,
	"noticeSentAt" timestamp NOT NULL,
	"organizationId" text,
	"pausedAt" timestamp,
	"reason" text,
	CONSTRAINT "inboundMailPause_pkey" PRIMARY KEY("organizationId","reason"),
	CONSTRAINT "inbound_mail_pause_reason_check" CHECK ("reason" in ('plan', 'storage', 'usage'))
);
--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "ownerActiveAt" timestamp;--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "syncPausedAt" timestamp;--> statement-breakpoint
ALTER TABLE "inboundMailPause" ADD CONSTRAINT "inboundMailPause_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;
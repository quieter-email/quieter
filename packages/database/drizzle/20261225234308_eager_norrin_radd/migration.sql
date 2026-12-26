CREATE TABLE "gmailLive" (
	"epoch" integer DEFAULT 0 NOT NULL,
	"googleSubject" text PRIMARY KEY,
	"holder" text NOT NULL,
	"movedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_live_holder_check" CHECK ("holder" in ('production', 'staging')),
	CONSTRAINT "gmail_live_epoch_check" CHECK ("epoch" >= 0)
);
--> statement-breakpoint
CREATE TABLE "gmailLivePermit" (
	"environment" text NOT NULL,
	"epoch" integer NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"googleSubject" text NOT NULL,
	"id" text PRIMARY KEY,
	CONSTRAINT "gmail_live_permit_environment_check" CHECK ("environment" in ('production', 'staging')),
	CONSTRAINT "gmail_live_permit_epoch_check" CHECK ("epoch" >= 0)
);
--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "liveAfterHistoryId" text;--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "liveEpoch" integer;--> statement-breakpoint
ALTER TABLE "gmailWatchState" ADD COLUMN "liveSince" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "gmail_live_permit_subject_expires_idx" ON "gmailLivePermit" ("googleSubject","expiresAt");--> statement-breakpoint
ALTER TABLE "gmailLivePermit" ADD CONSTRAINT "gmailLivePermit_googleSubject_gmailLive_googleSubject_fkey" FOREIGN KEY ("googleSubject") REFERENCES "gmailLive"("googleSubject") ON DELETE CASCADE;
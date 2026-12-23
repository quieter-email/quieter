CREATE TABLE "stagingAccess" (
	"email" text PRIMARY KEY,
	"grantedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staging_access_email_check" CHECK ("email" = lower(btrim("email")) and "email" like '%_@_%')
);

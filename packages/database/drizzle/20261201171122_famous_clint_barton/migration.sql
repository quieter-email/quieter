-- quieter:contract
CREATE TABLE "mailDomainCleanup" (
	"domain" text PRIMARY KEY,
	"notBefore" timestamp NOT NULL,
	"removedOwner" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mailDomain" ADD COLUMN "inboundStatus" text;--> statement-breakpoint
ALTER TABLE "mailDomain" ADD COLUMN "outboundStatus" text;--> statement-breakpoint
CREATE FUNCTION "queueMailDomainCleanup"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "mailDomainCleanup" ("domain", "notBefore", "removedOwner")
  VALUES (
    OLD."domain",
    CURRENT_TIMESTAMP,
    OLD."ownershipVerifiedAt" IS NOT NULL OR OLD."status" = 'verified'
  )
  ON CONFLICT ("domain") DO UPDATE SET
    "notBefore" = EXCLUDED."notBefore",
    "removedOwner" = "mailDomainCleanup"."removedOwner" OR EXCLUDED."removedOwner";
  RETURN OLD;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "mail_domain_queue_cleanup"
AFTER DELETE ON "mailDomain"
FOR EACH ROW EXECUTE FUNCTION "queueMailDomainCleanup"();

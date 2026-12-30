-- quieter:contract
-- Sizes per mailbox, kept by a trigger. No message is changed or removed.
CREATE TABLE "mailboxStorage" (
	"bytes" bigint NOT NULL,
	"mailboxId" text PRIMARY KEY
);
--> statement-breakpoint
ALTER TABLE "mailboxStorage" ADD CONSTRAINT "mailboxStorage_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE FUNCTION add_stored_mail(target text, change bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  step constant bigint := 100000000;
  total bigint;
BEGIN
  IF change = 0 THEN
    RETURN;
  END IF;
  UPDATE "mailboxStorage" SET "bytes" = "bytes" + change WHERE "mailboxId" = target RETURNING "bytes" INTO total;
  IF NOT FOUND THEN
    -- The mailbox and its counter are gone, or this is its first message.
    IF change < 0 THEN
      RETURN;
    END IF;
    INSERT INTO "mailboxStorage" AS storage ("bytes", "mailboxId") VALUES (change, target)
    ON CONFLICT ("mailboxId") DO UPDATE SET "bytes" = storage."bytes" + excluded."bytes"
    RETURNING storage."bytes" INTO total;
  END IF;
  IF total / step <> (total - change) / step THEN
    INSERT INTO "accountDeadline" AS deadline ("attempts", "dueAt", "kind", "subjectId")
    SELECT 0, timezone('UTC', now()), 'storage', "organization"."billingOwnerUserId"
    FROM "mailbox" INNER JOIN "organization" ON "organization"."id" = "mailbox"."organizationId"
    WHERE "mailbox"."id" = target AND "organization"."billingOwnerUserId" IS NOT NULL
    ON CONFLICT ("kind", "subjectId") DO UPDATE
    SET "attempts" = 0, "dueAt" = least(deadline."dueAt", excluded."dueAt");
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION count_stored_mail() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM add_stored_mail(NEW."mailboxId", coalesce(NEW."rawSizeBytes", 0));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM add_stored_mail(OLD."mailboxId", -coalesce(OLD."rawSizeBytes", 0));
  ELSIF NEW."mailboxId" = OLD."mailboxId" THEN
    PERFORM add_stored_mail(NEW."mailboxId", coalesce(NEW."rawSizeBytes", 0)::bigint - coalesce(OLD."rawSizeBytes", 0));
  ELSE
    PERFORM add_stored_mail(OLD."mailboxId", -coalesce(OLD."rawSizeBytes", 0));
    PERFORM add_stored_mail(NEW."mailboxId", coalesce(NEW."rawSizeBytes", 0));
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Writers wait until the trigger exists, so every message is counted exactly once.
LOCK TABLE "managedMailMessage" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO "mailboxStorage" ("bytes", "mailboxId")
SELECT sum("rawSizeBytes"), "mailboxId" FROM "managedMailMessage"
WHERE "rawSizeBytes" IS NOT NULL GROUP BY "mailboxId";
--> statement-breakpoint
-- Runs at commit, so the counter is locked last and only for a moment.
CREATE CONSTRAINT TRIGGER managed_mail_storage AFTER INSERT OR DELETE OR UPDATE OF "mailboxId", "rawSizeBytes"
ON "managedMailMessage" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION count_stored_mail();

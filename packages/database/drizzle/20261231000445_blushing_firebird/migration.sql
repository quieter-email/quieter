-- quieter:contract
-- Records when mail moved to Trash or Spam. No message is removed here.
ALTER TABLE "managedMailMessage" ADD COLUMN "discardedAt" timestamp;
--> statement-breakpoint
-- Milliseconds, so the date survives a round trip through the app unchanged.
CREATE FUNCTION set_discarded_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."mailboxState" = OLD."mailboxState" THEN
    RETURN NEW;
  END IF;
  NEW."discardedAt" := CASE
    WHEN NEW."mailboxState" IN ('spam', 'trash')
    THEN date_trunc('milliseconds', timezone('UTC', now()))
  END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER set_discarded_at BEFORE INSERT OR UPDATE OF "mailboxState" ON "managedMailMessage"
FOR EACH ROW EXECUTE FUNCTION set_discarded_at();
--> statement-breakpoint
-- Mail that is already there gets the full time from now on.
UPDATE "managedMailMessage"
SET "discardedAt" = date_trunc('milliseconds', timezone('UTC', now()))
WHERE "mailboxState" IN ('spam', 'trash');

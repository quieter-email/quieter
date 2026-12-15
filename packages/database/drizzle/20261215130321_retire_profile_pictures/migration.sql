-- quieter:contract
-- Release the parked R2 cleanup job on replacement, removal or a cascading owner deletion.
CREATE FUNCTION retire_profile_picture() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.image = OLD.image THEN
    RETURN NULL;
  END IF;

  UPDATE "mailObjectCleanup" SET "notBefore" = timezone('UTC', clock_timestamp())
  WHERE id = OLD.image AND provider = 'r2' AND key LIKE 'profile-pictures/%';
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER profile_picture_retirement AFTER UPDATE OF image OR DELETE ON "profilePicture"
FOR EACH ROW EXECUTE FUNCTION retire_profile_picture();

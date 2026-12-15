-- quieter:contract
CREATE FUNCTION "retireMemberAgentInboxes"() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."organizationId" = OLD."organizationId"
    AND NEW."userId" = OLD."userId"
    AND string_to_array(NEW.role, ',') && ARRAY['owner', 'admin']
    AND string_to_array(OLD.role, ',') && ARRAY['owner', 'admin'] THEN
    RETURN NEW;
  END IF;

  -- Run before the membership FK is cleared. Include previously revoked keys
  -- whose inboxes were kept open for the human owner.
  WITH revoked AS (
    UPDATE "agentCredential"
    SET "revokedAt" = coalesce("revokedAt", statement_timestamp()), "canSend" = false
    WHERE "memberId" = OLD.id
    RETURNING id
  ), retired AS (
    UPDATE "agentInbox"
    SET "retiredAt" = statement_timestamp()
    WHERE "credentialId" IN (SELECT id FROM revoked)
      AND "retiredAt" IS NULL
  )
  DELETE FROM "agentWebhook" WHERE "credentialId" IN (SELECT id FROM revoked);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "member_retire_agent_inboxes"
BEFORE DELETE OR UPDATE OF "organizationId", "userId", role ON member
FOR EACH ROW EXECUTE FUNCTION "retireMemberAgentInboxes"();

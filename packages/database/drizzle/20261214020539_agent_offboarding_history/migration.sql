-- quieter:contract
CREATE OR REPLACE FUNCTION "retireMemberAgentInboxes"() RETURNS trigger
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
      AND "mailboxId" IS NOT NULL
      AND "retiredAt" IS NULL
      AND ("expiresAt" IS NULL OR "expiresAt" > clock_timestamp())
  )
  DELETE FROM "agentWebhook" WHERE "credentialId" IN (SELECT id FROM revoked);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "releaseAgentMailboxOwnership"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- The issuer's grant cascades on departure. Keep transferred owners intact.
  DELETE FROM "mailboxOwnership" AS ownership
  USING "agentInbox" AS inbox, "agentCredential" AS credential
  WHERE ownership."memberId" = OLD.id
    AND ownership."mailboxId" = inbox."mailboxId"
    AND inbox."organizationId" = OLD."organizationId"
    AND credential.id = inbox."credentialId"
    AND credential."organizationId" = OLD."organizationId"
    AND credential."memberId" = OLD.id
    AND credential."userId" = OLD."userId";

  -- During account deletion the normal revocation UPDATE could recheck a
  -- foreign key to an already deleted user. Finish the cascade before revocation.
  IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = OLD."userId") THEN
    WITH removed AS (
      DELETE FROM "agentCredential" WHERE "memberId" = OLD.id RETURNING id
    )
    UPDATE "agentInbox" SET "retiredAt" = statement_timestamp()
    WHERE "credentialId" IN (SELECT id FROM removed)
      AND "mailboxId" IS NOT NULL
      AND "retiredAt" IS NULL
      AND ("expiresAt" IS NULL OR "expiresAt" > clock_timestamp());
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "retireDeletedUserAgentInboxes"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "agentInbox" AS inbox
  SET "retiredAt" = statement_timestamp()
  FROM "agentCredential" AS credential
  WHERE credential."userId" = OLD.id
    AND credential.id = inbox."credentialId"
    AND credential."organizationId" = inbox."organizationId"
    AND inbox."mailboxId" IS NOT NULL
    AND inbox."retiredAt" IS NULL
    AND (inbox."expiresAt" IS NULL OR inbox."expiresAt" > clock_timestamp());

  -- Archived inboxes also need their issuer's ownership released before the grant cascades.
  DELETE FROM "mailboxOwnership" AS ownership
  USING "agentInbox" AS inbox, "agentCredential" AS credential
  WHERE credential."userId" = OLD.id
    AND credential.id = inbox."credentialId"
    AND credential."organizationId" = inbox."organizationId"
    AND ownership."mailboxId" = inbox."mailboxId"
    AND ownership."memberId" = credential."memberId";
  RETURN OLD;
END;
$$;

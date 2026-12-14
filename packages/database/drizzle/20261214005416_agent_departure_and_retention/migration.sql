-- quieter:contract
CREATE FUNCTION "releaseAgentMailboxOwnership"() RETURNS trigger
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
    WHERE "credentialId" IN (SELECT id FROM removed) AND "retiredAt" IS NULL;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "member_release_agent_mailbox_ownership"
BEFORE DELETE ON member
FOR EACH ROW EXECUTE FUNCTION "releaseAgentMailboxOwnership"();
--> statement-breakpoint
CREATE FUNCTION "forgetOrganizationAgentInboxes"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "agentCredential" WHERE "organizationId" = OLD.id;
  DELETE FROM "agentInbox"
  WHERE "organizationId" = OLD.id AND "domainId" IS NOT NULL;

  -- Only hosted addresses stay reserved. Keep the operation constraint unique
  -- without retaining team, credential, or request identifiers.
  UPDATE "agentInbox"
  SET "organizationId" = '', "credentialId" = '', "operationId" = id, "requestHash" = '',
    "mailboxId" = NULL, "expiresAt" = NULL, "retiredAt" = statement_timestamp()
  WHERE "organizationId" = OLD.id AND "domainId" IS NULL;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "organization_forget_agent_inboxes"
BEFORE DELETE ON organization
FOR EACH ROW EXECUTE FUNCTION "forgetOrganizationAgentInboxes"();

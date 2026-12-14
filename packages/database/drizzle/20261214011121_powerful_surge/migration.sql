-- quieter:contract
ALTER TABLE "agentInbox" ALTER COLUMN "emailAddress" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agentInbox" ADD CONSTRAINT "agent_inbox_reservation_check" CHECK ("emailAddress" is not null or ("mailboxId" is null and "domainId" is not null));
--> statement-breakpoint
-- Preserve the issuer relationship before either cascading foreign key fires.
CREATE FUNCTION "retireDeletedUserAgentInboxes"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  WITH retired AS (
    UPDATE "agentInbox" AS inbox
    SET "retiredAt" = coalesce(inbox."retiredAt", statement_timestamp())
    FROM "agentCredential" AS credential
    WHERE credential."userId" = OLD.id
      AND credential.id = inbox."credentialId"
      AND credential."organizationId" = inbox."organizationId"
    RETURNING inbox."mailboxId", credential."memberId"
  )
  DELETE FROM "mailboxOwnership" AS ownership
  USING retired
  WHERE ownership."mailboxId" = retired."mailboxId"
    AND ownership."memberId" = retired."memberId";
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "user_retire_agent_inboxes"
BEFORE DELETE ON "user"
FOR EACH ROW EXECUTE FUNCTION "retireDeletedUserAgentInboxes"();

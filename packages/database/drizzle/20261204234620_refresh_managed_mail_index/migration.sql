-- quieter:contract
CREATE OR REPLACE FUNCTION public.mail_maintenance_refresh_managed_index() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_mailbox text;
  target_user text;
  source_kind text;
  requested_at timestamp;
BEGIN
  IF TG_TABLE_NAME = 'managedMailMessage' THEN
    -- Keep a claim from finishing before the new message is visible.
    PERFORM 1 FROM public."semanticIndexRequest" r
    WHERE r."mailboxId" = NEW."mailboxId" AND r.kind = 'mail'
      AND r."preparationPayer" IS NOT NULL
    ORDER BY r."userId"
    FOR NO KEY UPDATE;
  ELSIF NOT EXISTS (SELECT 1 FROM public."mailDispatchSettings" WHERE key = 'mail-dispatch-v1' AND enabled) THEN
    RETURN NEW;
  END IF;

  CASE TG_TABLE_NAME
    WHEN 'managedMailMessage' THEN
      target_mailbox := NEW."mailboxId";
      source_kind := 'mail';
    WHEN 'chatMessage' THEN
      SELECT "mailboxId", "userId" INTO target_mailbox, target_user
      FROM public.chat WHERE id = NEW."chatId";
      IF target_mailbox IS NULL THEN
        RETURN NEW;
      END IF;
      source_kind := 'chat';
    WHEN 'aiMemory' THEN
      target_mailbox := NEW.metadata->>'sourceMailboxId';
      target_user := NEW."userId";
      source_kind := 'memory';
  END CASE;

  requested_at := timezone('UTC', clock_timestamp());
  UPDATE public."semanticIndexRequest" r
  SET "requestedAt" = greatest(r."requestedAt", requested_at),
      "availableAt" = CASE WHEN r."completedAt" IS NOT NULL AND r."lastError" IS NULL
        AND (r."leaseExpiresAt" IS NULL OR r."leaseExpiresAt" <= requested_at)
        THEN least(r."availableAt", requested_at + interval '30 seconds') ELSE r."availableAt" END
  FROM public.mailbox m
  WHERE r.kind = source_kind AND m.id = r."mailboxId" AND m.provider = 'managed'
    AND (target_mailbox IS NULL OR m.id = target_mailbox)
    AND (target_user IS NULL OR r."userId" = target_user)
    AND (r.kind = 'memory' OR r."preparationPayer" IS NOT NULL)
    AND (r."leaseExpiresAt" IS NOT NULL OR r."completedAt" >= r."requestedAt");
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.enroll_mailbox_search() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'connected' AND NEW."organizationId" IS NOT NULL AND (
    TG_OP = 'INSERT' OR (NEW.status, NEW."organizationId", NEW."ownerUserId", NEW."managedOwnerUserId")
      IS DISTINCT FROM (OLD.status, OLD."organizationId", OLD."ownerUserId", OLD."managedOwnerUserId")
  ) THEN
    PERFORM public.mail_maintenance_enqueue('semantic-index-enroll',
      extract(epoch FROM statement_timestamp()) * 1000, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER enroll_mailbox_search
AFTER INSERT OR UPDATE OF status, "organizationId", "ownerUserId", "managedOwnerUserId" ON "mailbox"
FOR EACH ROW EXECUTE FUNCTION public.enroll_mailbox_search();

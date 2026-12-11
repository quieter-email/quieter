-- quieter:contract
-- Attach the UID projection to the existing writer after the state tables exist.
CREATE FUNCTION public.managed_imap_folder_for(direction text, placement text, provider_message_id text)
RETURNS public.managed_imap_folder_name
LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
RETURN (CASE WHEN placement <> 'draft' AND direction = 'outbound' AND starts_with(provider_message_id, 'draft:') THEN NULL ELSE CASE placement
  WHEN 'draft' THEN 'Drafts'
  WHEN 'done' THEN CASE direction WHEN 'inbound' THEN 'Archive' ELSE 'Sent' END
  WHEN 'spam' THEN 'Spam'
  WHEN 'trash' THEN 'Trash'
  WHEN 'active' THEN CASE direction WHEN 'inbound' THEN 'INBOX' ELSE 'Sent' END
END END)::public.managed_imap_folder_name;
--> statement-breakpoint
CREATE FUNCTION public.prepare_managed_imap_mailbox(target_mailbox_id text)
RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."managedImapFolder" WHERE "mailboxId" = target_mailbox_id) THEN
    RETURN;
  END IF;

  -- Share the mailbox revision lock already used by the placement writer.
  PERFORM 1 FROM public.mailbox WHERE id = target_mailbox_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM public."managedImapFolder" WHERE "mailboxId" = target_mailbox_id) THEN
    RETURN;
  END IF;

  INSERT INTO public."managedImapFolder" ("mailboxId", name)
  SELECT target_mailbox_id, unnest(enum_range(NULL::public.managed_imap_folder_name));

  WITH source AS MATERIALIZED (
    SELECT id, "createdAt", public.managed_imap_folder_for(direction, "mailboxState", "providerMessageId") AS folder
    FROM public."managedMailMessage"
    WHERE "mailboxId" = target_mailbox_id
    -- An existing writer can hold the message row while waiting on this mailbox.
    FOR KEY SHARE NOWAIT
  ), inserted AS (
    INSERT INTO public."managedImapEntry" ("mailboxId", folder, "messageId", uid)
    SELECT target_mailbox_id, folder, id,
      row_number() OVER (PARTITION BY folder ORDER BY "createdAt", id)
    FROM source WHERE folder IS NOT NULL
    RETURNING folder, uid
  ), latest AS (
    SELECT folder, max(uid) AS uid FROM inserted GROUP BY folder
  )
  UPDATE public."managedImapFolder" f SET "nextUid" = latest.uid + 1
    FROM latest WHERE f."mailboxId" = target_mailbox_id AND f.name = latest.folder;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.sync_managed_imap_entry()
RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  target_folder public.managed_imap_folder_name;
  next_uid bigint;
  was_answered boolean;
  was_flagged boolean;
BEGIN
  target_folder := public.managed_imap_folder_for(NEW.direction, NEW."mailboxState", NEW."providerMessageId");
  IF TG_OP = 'UPDATE' AND NEW."mailboxId" = OLD."mailboxId"
    AND target_folder IS NOT DISTINCT FROM public.managed_imap_folder_for(OLD.direction, OLD."mailboxState", OLD."providerMessageId")
    AND (target_folder IS DISTINCT FROM 'Drafts' OR (NEW."rawObjectProvider", NEW."rawObjectBucket", NEW."rawObjectKey", NEW."s3Bucket", NEW."s3Key")
      IS NOT DISTINCT FROM (OLD."rawObjectProvider", OLD."rawObjectBucket", OLD."rawObjectKey", OLD."s3Bucket", OLD."s3Key")) THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.mailbox WHERE id = NEW."mailboxId" FOR NO KEY UPDATE;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public."managedImapEntry" WHERE "messageId" = OLD.id
    RETURNING answered, flagged INTO was_answered, was_flagged;
  END IF;

  UPDATE public."managedImapFolder" SET "nextUid" = "nextUid" + 1
    WHERE "mailboxId" = NEW."mailboxId" AND name = target_folder AND "nextUid" < 4294967295
    RETURNING "nextUid" - 1 INTO next_uid;
  IF next_uid IS NOT NULL THEN
    INSERT INTO public."managedImapEntry" ("mailboxId", folder, "messageId", uid, answered, flagged)
    VALUES (NEW."mailboxId", target_folder, NEW.id, next_uid, coalesce(was_answered, false), coalesce(was_flagged, false));
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER managed_imap_entry_sync
AFTER INSERT OR UPDATE OF "mailboxId", direction, "mailboxState", "rawObjectProvider", "rawObjectBucket", "rawObjectKey", "s3Bucket", "s3Key"
ON public."managedMailMessage" FOR EACH ROW EXECUTE FUNCTION public.sync_managed_imap_entry();

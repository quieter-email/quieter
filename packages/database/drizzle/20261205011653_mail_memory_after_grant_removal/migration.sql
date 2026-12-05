-- quieter:contract
CREATE FUNCTION public.mail_maintenance_enroll_memory_after_grant_removal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  now_ms double precision := extract(epoch FROM statement_timestamp()) * 1000;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.mailbox
    WHERE id = OLD."mailboxId" AND provider = 'managed' AND status = 'connected'
      AND (TG_TABLE_NAME = 'mailboxGrant' OR "managedOwnerUserId" IS NULL)
  ) THEN
    PERFORM public.mail_maintenance_enqueue('memory-enroll', now_ms, OLD."mailboxId");
    PERFORM public.mail_maintenance_enqueue('memory-bootstrap', now_ms);
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER mail_maintenance_enroll_memory_after_grant_removal
AFTER DELETE ON public."mailboxGrant"
FOR EACH ROW EXECUTE FUNCTION public.mail_maintenance_enroll_memory_after_grant_removal();
--> statement-breakpoint
CREATE TRIGGER mail_maintenance_enroll_memory_after_grant_removal
AFTER DELETE ON public."mailboxDivisionGrant"
FOR EACH ROW EXECUTE FUNCTION public.mail_maintenance_enroll_memory_after_grant_removal();

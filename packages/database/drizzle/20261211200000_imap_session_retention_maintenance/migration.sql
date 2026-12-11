-- quieter:contract
-- Register IMAP session expirations for event-driven mail maintenance.
CREATE FUNCTION public.mail_maintenance_register_imap_session() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."expiresAt" < OLD."expiresAt" THEN
    PERFORM public.mail_maintenance_enqueue(
      'imap-session-retention',
      extract(epoch FROM NEW."expiresAt") * 1000
    );
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER mail_maintenance_register_imap_session
AFTER INSERT OR UPDATE OF "expiresAt" ON public."managedImapSession"
FOR EACH ROW EXECUTE FUNCTION public.mail_maintenance_register_imap_session();
--> statement-breakpoint
SELECT public.mail_maintenance_enqueue(
  'imap-session-retention',
  extract(epoch FROM min("expiresAt")) * 1000
)
FROM public."managedImapSession"
HAVING min("expiresAt") IS NOT NULL;

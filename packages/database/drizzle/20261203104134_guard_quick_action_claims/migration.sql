-- quieter:contract
CREATE FUNCTION public.guard_quick_action_claim() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('quieter.action_protocol', true) = 'personal-actions-v1'
    AND current_setting('quieter.quick_action_claim', true) IS DISTINCT FROM 'v1' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', CONSTRAINT = 'quieter_action_cutover',
      MESSAGE = 'Actions are temporarily unavailable while an update is being completed. Please try again shortly.';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER quick_action_claim_guard
BEFORE UPDATE OF "status", "leaseToken" ON public."mailboxAgentRun"
FOR EACH ROW WHEN (OLD."actionId" IS NOT NULL)
EXECUTE FUNCTION public.guard_quick_action_claim();

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE OR REPLACE FUNCTION public.run_event_rekap_closing()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.finalize_due_event_rekap();
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM public.recalculate_streaks();
END;
$$;
REVOKE ALL ON FUNCTION public.run_event_rekap_closing() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_event_rekap_closing() TO service_role;

DO $$
BEGIN
  IF COALESCE(current_setting('cron.timezone', true), 'GMT') NOT IN ('GMT', 'UTC', 'Etc/UTC') THEN
    RAISE EXCEPTION 'cron.timezone must be UTC/GMT for the scheduled WIB closing';
  END IF;
END $$;
SELECT cron.schedule('sigma-event-closing', '59 16 * * *', 'SELECT public.run_event_rekap_closing()');

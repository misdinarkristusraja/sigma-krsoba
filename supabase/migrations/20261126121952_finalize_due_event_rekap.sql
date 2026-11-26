CREATE OR REPLACE FUNCTION public.finalize_due_event_rekap()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event uuid; v_count integer := 0;
BEGIN
  FOR v_event IN
    SELECT DISTINCT r.event_id FROM public.rekap_poin_acara r
    JOIN public.events e ON e.id=r.event_id
    WHERE NOT r.is_final AND NOT e.is_draft
      AND now() >= ((e.tanggal_tugas + time '23:59') AT TIME ZONE 'Asia/Jakarta')
  LOOP
    PERFORM public.refresh_event_rekap(v_event);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_due_event_rekap() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_due_event_rekap() TO service_role;

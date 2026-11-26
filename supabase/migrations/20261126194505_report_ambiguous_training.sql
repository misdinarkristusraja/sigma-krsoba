CREATE OR REPLACE FUNCTION public.admin_recalc_rekap()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event uuid; v_processed integer := 0; v_unlinked integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id=auth.uid() AND role::text='Administrator'
  ) THEN RETURN jsonb_build_object('ok',false,'error','FORBIDDEN'); END IF;
  FOR v_event IN
    SELECT e.id FROM public.events e WHERE NOT e.is_draft AND e.tipe_event::text <> 'Misa_Harian'
      AND (EXISTS (SELECT 1 FROM public.assignments a WHERE a.event_id=e.id)
        OR EXISTS (SELECT 1 FROM public.scan_records s WHERE s.event_id=e.id)
        OR EXISTS (SELECT 1 FROM public.event_latihan l JOIN public.event_latihan_attendance a ON a.latihan_id=l.id WHERE l.event_id=e.id))
    ORDER BY e.id
  LOOP
    v_processed := v_processed + public.refresh_event_rekap(v_event);
  END LOOP;
  PERFORM public.recalculate_streaks();
  SELECT count(*) INTO v_unlinked FROM public.scan_records s LEFT JOIN public.events e ON e.id=s.event_id WHERE s.event_id IS NULL OR (s.scan_type::text IN ('latihan','walkin_latihan') AND s.latihan_id IS NULL AND e.tipe_event::text <> 'Mingguan' AND e.min_sesi_latihan > 1);
  RETURN jsonb_build_object('ok',true,'processed',v_processed,'unlinked_scans',v_unlinked);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_recalc_rekap() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_recalc_rekap() TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_event_rekap(p_event_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid; v_result jsonb; v_count integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  DELETE FROM public.rekap_poin_acara r WHERE r.event_id=p_event_id
    AND NOT EXISTS (SELECT 1 FROM public.assignments a WHERE a.event_id=p_event_id AND a.user_id=r.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.scan_records s WHERE s.event_id=p_event_id AND s.user_id=r.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
      WHERE a.event_id=p_event_id AND (s.requester_id=r.user_id OR s.pengganti_id=r.user_id));
  FOR v_user IN
    SELECT a.user_id FROM public.assignments a WHERE a.event_id=p_event_id
    UNION SELECT s.user_id FROM public.scan_records s WHERE s.event_id=p_event_id
    UNION SELECT s.requester_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id
    UNION SELECT s.pengganti_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id AND s.pengganti_id IS NOT NULL
  LOOP
    v_result := public.calculate_event_rekap(p_event_id,v_user,now());
    IF (v_result->>'ok')::boolean THEN
      INSERT INTO public.rekap_poin_acara(event_id,user_id,week_start,is_final,is_dijadwalkan,is_hadir_tugas,is_hadir_latihan,sessions_attended,sessions_required,poin,kondisi)
      VALUES (p_event_id,v_user,(v_result->>'week_start')::date,(v_result->>'final')::boolean,
        (v_result->>'scheduled')::boolean,(v_result->>'hadir_tugas')::boolean,(v_result->>'hadir_latihan')::boolean,
        (v_result->>'sessions_attended')::integer,(v_result->>'sessions_required')::integer,
        (v_result->>'poin')::integer,v_result->>'kondisi')
      ON CONFLICT (event_id,user_id) DO UPDATE SET week_start=EXCLUDED.week_start,is_final=EXCLUDED.is_final,
        is_dijadwalkan=EXCLUDED.is_dijadwalkan,is_hadir_tugas=EXCLUDED.is_hadir_tugas,
        is_hadir_latihan=EXCLUDED.is_hadir_latihan,sessions_attended=EXCLUDED.sessions_attended,
        sessions_required=EXCLUDED.sessions_required,poin=EXCLUDED.poin,kondisi=EXCLUDED.kondisi,last_updated=now();
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_event_rekap(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_event_rekap(uuid) TO service_role;

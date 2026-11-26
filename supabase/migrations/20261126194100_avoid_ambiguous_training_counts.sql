CREATE OR REPLACE FUNCTION public.calculate_event_rekap(p_event_id uuid, p_user_id uuid, p_as_of timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_week_start date;
  v_final boolean;
  v_scheduled boolean;
  v_duty boolean;
  v_training boolean;
  v_walk_in boolean;
  v_swap boolean;
  v_excused boolean;
  v_required integer;
  v_sessions integer;
  v_poin integer;
  v_kondisi varchar;
BEGIN
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id AND NOT is_draft AND tipe_event::text <> 'Misa_Harian';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'EVENT_NOT_FOUND'); END IF;
  v_week_start := v_event.tanggal_tugas - ((extract(dow FROM v_event.tanggal_tugas)::integer + 1) % 7);
  v_final := p_as_of >= ((v_event.tanggal_tugas + time '23:59') AT TIME ZONE 'Asia/Jakarta');
  v_required := CASE WHEN v_event.tipe_event::text = 'Mingguan' THEN 1 ELSE v_event.min_sesi_latihan END;
  SELECT count(*) INTO v_sessions FROM (
    SELECT COALESCE(s.latihan_id::text, 'unspecified') AS session_key
    FROM public.scan_records s WHERE s.event_id=p_event_id AND s.user_id=p_user_id
      AND s.scan_type::text IN ('latihan','walkin_latihan') AND s.timestamp <= p_as_of
      AND (s.latihan_id IS NOT NULL OR (v_required = 1
        AND NOT EXISTS (SELECT 1 FROM public.scan_records identified WHERE identified.event_id=p_event_id AND identified.user_id=p_user_id
          AND identified.latihan_id IS NOT NULL AND identified.scan_type::text IN ('latihan','walkin_latihan') AND identified.timestamp <= p_as_of)
        AND NOT EXISTS (SELECT 1 FROM public.event_latihan_attendance a JOIN public.event_latihan l ON l.id=a.latihan_id
          WHERE l.event_id=p_event_id AND a.user_id=p_user_id AND a.marked_at <= p_as_of)))
      AND NOT EXISTS (SELECT 1 FROM public.event_latihan_attendance a
        WHERE a.latihan_id=s.latihan_id AND a.user_id=s.user_id AND NOT a.hadir AND a.marked_at <= p_as_of)
    UNION
    SELECT a.latihan_id::text FROM public.event_latihan_attendance a
    JOIN public.event_latihan l ON l.id=a.latihan_id
    WHERE l.event_id=p_event_id AND a.user_id=p_user_id AND a.hadir AND a.marked_at <= p_as_of
  ) sessions;
  v_training := v_sessions >= v_required;
  SELECT EXISTS(SELECT 1 FROM public.assignments WHERE event_id=p_event_id AND user_id=p_user_id) INTO v_scheduled;
  SELECT EXISTS(SELECT 1 FROM public.scan_records WHERE event_id=p_event_id AND user_id=p_user_id
    AND scan_type::text IN ('tugas','walkin_tugas') AND timestamp <= p_as_of) INTO v_duty;
  SELECT EXISTS(SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
    WHERE a.event_id=p_event_id AND s.pengganti_id=p_user_id AND s.status::text='Replaced') INTO v_swap;
  SELECT EXISTS(SELECT 1 FROM public.scan_records WHERE event_id=p_event_id AND user_id=p_user_id
    AND scan_type::text='walkin_tugas' AND is_walk_in AND timestamp <= p_as_of) AND NOT v_swap INTO v_walk_in;
  SELECT EXISTS(SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
    WHERE a.event_id=p_event_id AND s.requester_id=p_user_id AND s.status::text IN ('Approved_PIC','Offered')) INTO v_excused;
  SELECT p.poin,p.kondisi INTO v_poin,v_kondisi FROM public.hitung_poin_kondisi(
    v_scheduled,v_duty,v_training,v_walk_in,v_swap,v_excused) p;
  IF NOT v_final AND NOT v_duty THEN v_poin := NULL; v_kondisi := NULL; END IF;
  RETURN jsonb_build_object('ok',true,'event_id',p_event_id,'user_id',p_user_id,
    'week_start',v_week_start,'final',v_final,'scheduled',v_scheduled,'hadir_tugas',v_duty,
    'hadir_latihan',v_training,'sessions_attended',v_sessions,'sessions_required',v_required,
    'is_walk_in',v_walk_in,'is_swap_pengganti',v_swap,'poin',v_poin,'kondisi',v_kondisi);
END;
$$;
REVOKE ALL ON FUNCTION public.calculate_event_rekap(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_event_rekap(uuid,uuid,timestamptz) TO service_role;

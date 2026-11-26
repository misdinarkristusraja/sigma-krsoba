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
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id AND NOT is_draft;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'EVENT_NOT_FOUND'); END IF;
  v_week_start := v_event.tanggal_tugas - ((extract(dow FROM v_event.tanggal_tugas)::integer + 1) % 7);
  v_final := p_as_of >= ((v_event.tanggal_tugas + time '23:59') AT TIME ZONE 'Asia/Jakarta');
  v_required := CASE WHEN v_event.tipe_event::text = 'Mingguan' THEN 1 ELSE v_event.min_sesi_latihan END;
  SELECT count(*) INTO v_sessions FROM (
    SELECT COALESCE(s.latihan_id::text, 'unspecified') AS session_key
    FROM public.scan_records s WHERE s.event_id=p_event_id AND s.user_id=p_user_id
      AND s.scan_type::text IN ('latihan','walkin_latihan') AND s.timestamp <= p_as_of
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



CREATE OR REPLACE FUNCTION public.refresh_event_rekap(p_event_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid; v_result jsonb; v_count integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  DELETE FROM public.rekap_poin_acara r WHERE r.event_id=p_event_id
    AND NOT EXISTS (SELECT 1 FROM public.assignments a WHERE a.event_id=p_event_id AND a.user_id=r.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.scan_records s WHERE s.event_id=p_event_id AND s.user_id=r.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.event_latihan_attendance a JOIN public.event_latihan l ON l.id=a.latihan_id WHERE l.event_id=p_event_id AND a.user_id=r.user_id AND a.hadir)
    AND NOT EXISTS (SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
      WHERE a.event_id=p_event_id AND (s.requester_id=r.user_id OR s.pengganti_id=r.user_id));
  FOR v_user IN
    SELECT a.user_id FROM public.assignments a WHERE a.event_id=p_event_id
    UNION SELECT s.user_id FROM public.scan_records s WHERE s.event_id=p_event_id
    UNION SELECT a.user_id FROM public.event_latihan_attendance a JOIN public.event_latihan l ON l.id=a.latihan_id WHERE l.event_id=p_event_id AND a.hadir
    UNION SELECT s.requester_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id
    UNION SELECT s.pengganti_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id AND s.pengganti_id IS NOT NULL
  LOOP
    v_result := public.calculate_event_rekap(p_event_id,v_user,now());
    IF (v_result->>'ok')::boolean THEN
      INSERT INTO public.rekap_poin_acara(event_id,user_id,week_start,is_final,is_dijadwalkan,is_hadir_tugas,is_hadir_latihan,sessions_attended,sessions_required,is_walk_in,is_swap_pengganti,poin,kondisi)
      VALUES (p_event_id,v_user,(v_result->>'week_start')::date,(v_result->>'final')::boolean,
        (v_result->>'scheduled')::boolean,(v_result->>'hadir_tugas')::boolean,(v_result->>'hadir_latihan')::boolean,
        (v_result->>'sessions_attended')::integer,(v_result->>'sessions_required')::integer,
        (v_result->>'is_walk_in')::boolean,(v_result->>'is_swap_pengganti')::boolean,(v_result->>'poin')::integer,v_result->>'kondisi')
      ON CONFLICT (event_id,user_id) DO UPDATE SET week_start=EXCLUDED.week_start,is_final=EXCLUDED.is_final,
        is_dijadwalkan=EXCLUDED.is_dijadwalkan,is_hadir_tugas=EXCLUDED.is_hadir_tugas,
        is_hadir_latihan=EXCLUDED.is_hadir_latihan,sessions_attended=EXCLUDED.sessions_attended,
        sessions_required=EXCLUDED.sessions_required,is_walk_in=EXCLUDED.is_walk_in,is_swap_pengganti=EXCLUDED.is_swap_pengganti,poin=EXCLUDED.poin,kondisi=EXCLUDED.kondisi,last_updated=now();
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_event_rekap(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_event_rekap(uuid) TO service_role;



CREATE OR REPLACE FUNCTION public.refresh_rekap_from_event_data()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_old_event uuid; v_new_event uuid;
BEGIN
  IF TG_TABLE_NAME = 'events' THEN
    v_new_event := NEW.id;
    IF NEW.is_draft THEN
      DELETE FROM public.rekap_poin_acara WHERE event_id=NEW.id;
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'event_latihan_attendance' THEN
    IF TG_OP <> 'INSERT' THEN SELECT event_id INTO v_old_event FROM public.event_latihan WHERE id=OLD.latihan_id; END IF;
    IF TG_OP <> 'DELETE' THEN SELECT event_id INTO v_new_event FROM public.event_latihan WHERE id=NEW.latihan_id; END IF;
  ELSIF TG_TABLE_NAME = 'swap_requests' THEN
    IF TG_OP <> 'INSERT' THEN SELECT event_id INTO v_old_event FROM public.assignments WHERE id=OLD.assignment_id; END IF;
    IF TG_OP <> 'DELETE' THEN SELECT event_id INTO v_new_event FROM public.assignments WHERE id=NEW.assignment_id; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN v_old_event := OLD.event_id; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_event := NEW.event_id; END IF;
  END IF;
  IF v_old_event IS NOT NULL THEN PERFORM public.refresh_event_rekap(v_old_event); END IF;
  IF v_new_event IS NOT NULL AND v_new_event IS DISTINCT FROM v_old_event THEN PERFORM public.refresh_event_rekap(v_new_event); END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_rekap_from_event_data() FROM PUBLIC, anon, authenticated;


CREATE TRIGGER refresh_rekap_attendance AFTER INSERT OR UPDATE OR DELETE ON public.event_latihan_attendance FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();

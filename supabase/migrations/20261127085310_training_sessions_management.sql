CREATE OR REPLACE FUNCTION public.save_training_sessions(p_event_id uuid, p_sessions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session jsonb;
  v_id uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_event public.events%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id=auth.uid()
      AND role::text IN ('Administrator','Pengurus','Pendamping')
      AND status::text='Active' AND NOT COALESCE(is_suspended,false)
  ) THEN
    RETURN jsonb_build_object('ok',false,'error','FORBIDDEN');
  END IF;
  IF jsonb_typeof(p_sessions) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_SESSIONS');
  END IF;
  SELECT * INTO v_event FROM public.events WHERE id=p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','EVENT_NOT_FOUND'); END IF;
  IF v_event.tanpa_latihan AND jsonb_array_length(p_sessions)>0 THEN
    RETURN jsonb_build_object('ok',false,'error','EVENT_WITHOUT_TRAINING');
  END IF;
  PERFORM 1 FROM public.event_latihan WHERE event_id=p_event_id ORDER BY id FOR UPDATE;
  FOR v_session IN SELECT value FROM jsonb_array_elements(p_sessions) LOOP
    IF COALESCE(v_session->>'tanggal','') !~ '^\d{4}-\d{2}-\d{2}$'
       OR COALESCE(v_session->>'jam','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
    END IF;
    IF NULLIF(v_session->>'id','') IS NOT NULL THEN
      v_id := (v_session->>'id')::uuid;
      IF v_id=ANY(v_ids) OR NOT EXISTS (SELECT 1 FROM public.event_latihan WHERE id=v_id AND event_id=p_event_id) THEN
        RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
      END IF;
      v_ids := array_append(v_ids,v_id);
      IF EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.id=v_id
        AND (l.tanggal IS DISTINCT FROM (v_session->>'tanggal')::date OR l.jam IS DISTINCT FROM v_session->>'jam')
        AND (EXISTS (SELECT 1 FROM public.event_latihan_attendance a WHERE a.latihan_id=l.id)
          OR EXISTS (SELECT 1 FROM public.scan_records s WHERE s.latihan_id=l.id))) THEN
        RETURN jsonb_build_object('ok',false,'error','SESSION_HAS_ATTENDANCE');
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.event_id=p_event_id AND NOT (l.id=ANY(v_ids))
    AND (EXISTS (SELECT 1 FROM public.event_latihan_attendance a WHERE a.latihan_id=l.id)
      OR EXISTS (SELECT 1 FROM public.scan_records s WHERE s.latihan_id=l.id))) THEN
    RETURN jsonb_build_object('ok',false,'error','SESSION_HAS_ATTENDANCE');
  END IF;
  IF NOT v_event.is_draft AND NOT v_event.tanpa_latihan
    AND jsonb_array_length(p_sessions) < (CASE WHEN v_event.tipe_event::text='Mingguan' THEN 1 ELSE v_event.min_sesi_latihan END) THEN
    RETURN jsonb_build_object('ok',false,'error','TOO_FEW_SESSIONS');
  END IF;
  DELETE FROM public.event_latihan WHERE event_id=p_event_id AND NOT (id=ANY(v_ids));
  FOR v_session IN SELECT value FROM jsonb_array_elements(p_sessions) LOOP
    IF NULLIF(v_session->>'id','') IS NULL THEN
      INSERT INTO public.event_latihan(event_id,tanggal,jam,lokasi,catatan)
      VALUES (p_event_id,(v_session->>'tanggal')::date,v_session->>'jam',NULLIF(v_session->>'lokasi',''),NULLIF(v_session->>'catatan',''));
    ELSE
      UPDATE public.event_latihan SET tanggal=(v_session->>'tanggal')::date,jam=v_session->>'jam',
        lokasi=NULLIF(v_session->>'lokasi',''),catatan=NULLIF(v_session->>'catatan','')
      WHERE id=(v_session->>'id')::uuid AND event_id=p_event_id;
    END IF;
  END LOOP;
  UPDATE public.events SET
    tanggal_latihan=(SELECT tanggal FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id LIMIT 1),
    latihan_hari_alt=(SELECT tanggal FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id OFFSET 1 LIMIT 1),
    latihan_times=COALESCE(ARRAY(SELECT jam FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id LIMIT 1),ARRAY[]::text[])
  WHERE id=p_event_id;
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.save_training_sessions(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_training_sessions(uuid,jsonb) TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.event_latihan FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.validate_training_before_publish()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  IF NOT NEW.is_draft AND NOT NEW.tanpa_latihan AND NEW.tipe_event::text <> 'Misa_Harian'
    AND (OLD.is_draft OR OLD.tanpa_latihan) THEN
    SELECT count(*) INTO v_count FROM public.event_latihan WHERE event_id=NEW.id;
    IF v_count=0 AND NEW.tanggal_latihan IS NOT NULL THEN v_count := 1; END IF;
    IF v_count < (CASE WHEN NEW.tipe_event::text='Mingguan' THEN 1 ELSE NEW.min_sesi_latihan END) THEN
      RAISE EXCEPTION 'Jumlah sesi latihan kurang dari minimum';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_training_before_publish BEFORE UPDATE OF is_draft, min_sesi_latihan, tanpa_latihan ON public.events
FOR EACH ROW EXECUTE FUNCTION public.validate_training_before_publish();

INSERT INTO public.event_latihan(event_id,tanggal,jam)
SELECT e.id,e.tanggal_latihan,replace(e.latihan_times[1],'.',':')
FROM public.events e
WHERE NOT e.tanpa_latihan AND e.tipe_event::text <> 'Misa_Harian'
  AND e.tanggal_latihan IS NOT NULL AND e.latihan_hari_alt IS NULL
  AND e.latihan_times[1] ~ '^([01][0-9]|2[0-3])[:.][0-5][0-9]$'
  AND NOT EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.event_id=e.id);

CREATE OR REPLACE FUNCTION get_public_schedule()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSONB;
BEGIN
  SELECT COALESCE(
    jsonb_agg(ev_row ORDER BY (ev_row->>'tanggal_tugas')),
    '[]'::jsonb
  )
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'id',              e.id,
      'perayaan',        e.perayaan,
      'nama_event',      e.nama_event,
      'tanggal_tugas',   e.tanggal_tugas,
      'tanggal_latihan', e.tanggal_latihan,
      'latihan_hari_alt', e.latihan_hari_alt,
      'event_latihan', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'tanggal', l.tanggal, 'jam', l.jam, 'lokasi', l.lokasi) ORDER BY l.tanggal,l.jam,l.id), '[]'::jsonb) FROM public.event_latihan l WHERE l.event_id=e.id),
      'tanpa_latihan',   e.tanpa_latihan,
      'tipe_event',      e.tipe_event,
      'jumlah_misa',     e.jumlah_misa,
      'warna_liturgi',   e.warna_liturgi,
      'latihan_times',   e.latihan_times,
      'latihan_notes',   e.latihan_notes,
      'slot_schedule', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'slot', matches[1]::integer,
          'jam', matches[2],
          'tanggal', COALESCE(matches[4], e.tanggal_tugas::text)
        )), '[]'::jsonb)
        FROM regexp_matches(COALESCE(e.draft_note, ''), 'Slot[[:space:]]+([0-9]+):[[:space:]]*([0-9.]+)([|]([0-9]{4}-[0-9]{2}-[0-9]{2}))?', 'gi') AS matches
      ),
      'assignments', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'slot_number', a.slot_number,
            'users', jsonb_build_object(
              'nama_panggilan', u.nama_panggilan,
              'lingkungan',     u.lingkungan
            )
          )
        ), '[]'::jsonb)
        FROM assignments a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.event_id = e.id
      ),
      'event_pics', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'slot',   ep.slot,
            'nama',   ep.nama,
            'urutan', ep.urutan
          ) ORDER BY ep.urutan
        ), '[]'::jsonb)
        FROM event_pics ep
        WHERE ep.event_id = e.id
      ),
      'event_pelatih', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'nama',   epl.nama,
            'urutan', epl.urutan
          ) ORDER BY epl.urutan
        ), '[]'::jsonb)
        FROM event_pelatih epl
        WHERE epl.event_id = e.id
      )
    ) AS ev_row
    FROM events e
    WHERE e.tanggal_tugas >= CURRENT_DATE
      AND e.tipe_event::TEXT != 'Misa_Harian'
      AND e.is_draft = false
    ORDER BY e.tanggal_tugas
    LIMIT 12
  ) sub;

  RETURN COALESCE(result, '[]'::jsonb);
END;
$$;




CREATE OR REPLACE FUNCTION public.calculate_event_rekap(p_event_id uuid, p_user_id uuid, p_as_of timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_pending boolean;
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
  v_required := CASE WHEN v_event.tanpa_latihan THEN 0 WHEN v_event.tipe_event::text = 'Mingguan' THEN 1 ELSE v_event.min_sesi_latihan END;
  SELECT EXISTS (SELECT 1 FROM public.scan_records s WHERE s.event_id=p_event_id AND s.user_id=p_user_id AND s.is_anomaly AND s.anomaly_review_status IS NULL AND s.timestamp <= p_as_of) INTO v_pending;
  WITH training_scans AS (
    SELECT s.latihan_id, s.user_id
    FROM public.scan_records s
    LEFT JOIN public.event_latihan l ON l.id=s.latihan_id AND l.event_id=s.event_id
    WHERE s.event_id=p_event_id AND s.user_id=p_user_id
      AND (NOT s.is_anomaly OR s.anomaly_review_status = 'approved') AND s.scan_type::text IN ('latihan','walkin_latihan') AND s.timestamp <= p_as_of
      AND (s.latihan_id IS NULL OR l.id IS NOT NULL)
  )
  SELECT count(*) INTO v_sessions FROM (
    SELECT COALESCE(s.latihan_id::text, 'unspecified') AS session_key
    FROM training_scans s
    WHERE (s.latihan_id IS NOT NULL OR (v_required = 1
        AND NOT EXISTS (SELECT 1 FROM training_scans identified WHERE identified.latihan_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.event_latihan_attendance a JOIN public.event_latihan l ON l.id=a.latihan_id
          WHERE l.event_id=p_event_id AND a.user_id=p_user_id AND a.marked_at <= p_as_of)))
      AND NOT EXISTS (SELECT 1 FROM public.event_latihan_attendance a
        WHERE a.latihan_id=s.latihan_id AND a.user_id=s.user_id AND NOT a.hadir AND a.marked_at <= p_as_of)
    UNION
    SELECT a.latihan_id::text FROM public.event_latihan_attendance a
    JOIN public.event_latihan l ON l.id=a.latihan_id
    WHERE l.event_id=p_event_id AND a.user_id=p_user_id AND a.hadir AND a.marked_at <= p_as_of
      AND NOT EXISTS (SELECT 1 FROM public.scan_records s WHERE s.id=a.scan_record_id AND s.is_anomaly AND s.anomaly_review_status IS DISTINCT FROM 'approved')
  ) sessions;
  IF v_required = 0 THEN v_sessions := 0; END IF;
  v_training := v_required > 0 AND v_sessions >= v_required;
  SELECT EXISTS(SELECT 1 FROM public.assignments WHERE event_id=p_event_id AND user_id=p_user_id) INTO v_scheduled;
  SELECT EXISTS(SELECT 1 FROM public.scan_records WHERE event_id=p_event_id AND user_id=p_user_id
    AND (NOT is_anomaly OR anomaly_review_status = 'approved') AND scan_type::text IN ('tugas','walkin_tugas') AND timestamp <= p_as_of) INTO v_duty;
  SELECT EXISTS(SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
    WHERE a.event_id=p_event_id AND s.pengganti_id=p_user_id AND s.status::text='Replaced') INTO v_swap;
  SELECT EXISTS(SELECT 1 FROM public.scan_records WHERE event_id=p_event_id AND user_id=p_user_id
    AND (NOT is_anomaly OR anomaly_review_status = 'approved') AND scan_type::text='walkin_tugas' AND is_walk_in AND timestamp <= p_as_of) AND NOT v_swap INTO v_walk_in;
  SELECT EXISTS(SELECT 1 FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id
    WHERE a.event_id=p_event_id AND s.requester_id=p_user_id AND s.status::text IN ('Approved_PIC','Offered')) INTO v_excused;
  SELECT p.poin,p.kondisi INTO v_poin,v_kondisi FROM public.hitung_poin_kondisi(
    v_scheduled,v_duty,v_training,v_walk_in,v_swap,v_excused) p;
  IF v_pending THEN v_final := false; END IF;
  IF v_pending OR (NOT v_final AND NOT v_duty) THEN v_poin := NULL; v_kondisi := NULL; END IF;
  RETURN jsonb_build_object('ok',true,'event_id',p_event_id,'user_id',p_user_id,
    'week_start',v_week_start,'final',v_final,'scheduled',v_scheduled,'hadir_tugas',v_duty,
    'hadir_latihan',v_training,'sessions_attended',v_sessions,'sessions_required',v_required,
    'is_walk_in',v_walk_in,'is_swap_pengganti',v_swap,'poin',v_poin,'kondisi',v_kondisi);
END;
$$;
REVOKE ALL ON FUNCTION public.calculate_event_rekap(uuid,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_event_rekap(uuid,uuid,timestamptz) TO service_role;



CREATE TRIGGER refresh_rekap_training_requirement AFTER UPDATE OF tanpa_latihan ON public.events FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();

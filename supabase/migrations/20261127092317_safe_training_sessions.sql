CREATE OR REPLACE FUNCTION public.save_training_sessions(p_event_id uuid, p_sessions jsonb, p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session jsonb;
  v_id uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_event public.events%ROWTYPE;
  v_current jsonb;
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
  PERFORM 1 FROM public.event_latihan WHERE event_id=p_event_id ORDER BY id FOR UPDATE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'tanggal',tanggal,'jam',jam,'lokasi',lokasi,'catatan',catatan) ORDER BY id),'[]'::jsonb) INTO v_current FROM public.event_latihan WHERE event_id=p_event_id;
  IF p_expected IS NULL OR v_current IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'error','STALE_SESSIONS');
  END IF;
  FOR v_session IN SELECT value FROM jsonb_array_elements(p_sessions) LOOP
    IF COALESCE(v_session->>'tanggal','') !~ '^\d{4}-\d{2}-\d{2}$'
       OR COALESCE(v_session->>'jam','') !~ '^([01][0-9]|2[0-3])[:.][0-5][0-9]$' THEN
      RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
    END IF;
    IF NULLIF(v_session->>'id','') IS NOT NULL THEN
      v_id := (v_session->>'id')::uuid;
      IF v_id=ANY(v_ids) OR NOT EXISTS (SELECT 1 FROM public.event_latihan WHERE id=v_id AND event_id=p_event_id) THEN
        RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
      END IF;
      v_ids := array_append(v_ids,v_id);
      IF EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.id=v_id
        AND (l.tanggal IS DISTINCT FROM (v_session->>'tanggal')::date OR replace(l.jam,'.',':') IS DISTINCT FROM replace(v_session->>'jam','.',':'))
        AND (EXISTS (SELECT 1 FROM public.event_latihan_attendance a WHERE a.latihan_id=l.id)
          OR EXISTS (SELECT 1 FROM public.scan_records s WHERE s.latihan_id=l.id)
          OR EXISTS (SELECT 1 FROM public.event_latihan_absence x WHERE x.latihan_id=l.id))) THEN
        RETURN jsonb_build_object('ok',false,'error','SESSION_HAS_ATTENDANCE');
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.event_id=p_event_id AND NOT (l.id=ANY(v_ids))
    AND (EXISTS (SELECT 1 FROM public.event_latihan_attendance a WHERE a.latihan_id=l.id)
      OR EXISTS (SELECT 1 FROM public.scan_records s WHERE s.latihan_id=l.id)
          OR EXISTS (SELECT 1 FROM public.event_latihan_absence x WHERE x.latihan_id=l.id))) THEN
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
      VALUES (p_event_id,(v_session->>'tanggal')::date,replace(v_session->>'jam','.',':'),NULLIF(v_session->>'lokasi',''),NULLIF(v_session->>'catatan',''));
    ELSE
      UPDATE public.event_latihan SET tanggal=(v_session->>'tanggal')::date,jam=replace(v_session->>'jam','.',':'),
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

REVOKE ALL ON FUNCTION public.save_training_sessions(uuid,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_training_sessions(uuid,jsonb,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.save_training_sessions(uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_initial_training_session()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT NEW.tanpa_latihan AND NEW.tanggal_latihan IS NOT NULL
    AND NEW.latihan_times[1] ~ '^([01][0-9]|2[0-3])[:.][0-5][0-9]$' THEN
    INSERT INTO public.event_latihan(event_id,tanggal,jam,catatan)
    VALUES (NEW.id,NEW.tanggal_latihan,replace(NEW.latihan_times[1],'.',':'),NULLIF(NEW.latihan_notes,''));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.create_initial_training_session() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER create_initial_training_session AFTER INSERT ON public.events
FOR EACH ROW EXECUTE FUNCTION public.create_initial_training_session();

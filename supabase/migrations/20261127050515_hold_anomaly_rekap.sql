ALTER TABLE public.scan_records ADD COLUMN anomaly_review_status text CHECK (anomaly_review_status IN ('approved','rejected'));
CREATE TABLE public.scan_anomaly_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id uuid NOT NULL REFERENCES public.scan_records(id),
  reviewer_id uuid NOT NULL REFERENCES public.users(id),
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.scan_anomaly_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY scan_anomaly_reviews_staff_read ON public.scan_anomaly_reviews FOR SELECT TO authenticated USING (public.is_staff());
REVOKE ALL ON public.scan_anomaly_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.scan_anomaly_reviews TO authenticated;

CREATE FUNCTION public.protect_scan_anomaly_review()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user = 'authenticated' AND TG_OP = 'INSERT' AND NEW.anomaly_review_status IS NOT NULL THEN
    RAISE EXCEPTION 'Anomaly decisions must use review_scan_anomaly';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'authenticated' AND OLD.is_anomaly THEN
      RAISE EXCEPTION 'Anomaly records cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF current_user = 'authenticated' AND (
    OLD.is_anomaly
    OR NEW.anomaly_review_status IS DISTINCT FROM OLD.anomaly_review_status
    OR NEW.is_anomaly IS DISTINCT FROM OLD.is_anomaly
    OR NEW.anomaly_reason IS DISTINCT FROM OLD.anomaly_reason
  ) THEN
    RAISE EXCEPTION 'Anomaly review must use review_scan_anomaly';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_scan_anomaly_review BEFORE INSERT OR UPDATE OR DELETE ON public.scan_records
FOR EACH ROW EXECUTE FUNCTION public.protect_scan_anomaly_review();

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
  v_required := CASE WHEN v_event.tipe_event::text = 'Mingguan' THEN 1 ELSE v_event.min_sesi_latihan END;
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
  v_training := v_sessions >= v_required;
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


CREATE FUNCTION public.review_scan_anomaly(p_scan_id uuid, p_decision text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_scan public.scan_records%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff() THEN
    RETURN jsonb_build_object('ok',false,'error','FORBIDDEN');
  END IF;
  IF p_decision NOT IN ('approved','rejected') OR p_decision IS NULL OR p_reason IS NULL OR length(trim(p_reason))=0 THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_DECISION');
  END IF;
  SELECT * INTO v_scan FROM public.scan_records WHERE id=p_scan_id FOR UPDATE;
  IF NOT FOUND OR NOT v_scan.is_anomaly THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_ANOMALY');
  END IF;
  INSERT INTO public.scan_anomaly_reviews(scan_id,reviewer_id,decision,reason) VALUES (p_scan_id,auth.uid(),p_decision,trim(p_reason));
  UPDATE public.scan_records SET anomaly_review_status=p_decision WHERE id=p_scan_id;
  PERFORM public.recalculate_streaks();
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.review_scan_anomaly(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_scan_anomaly(uuid,text,text) TO authenticated;

BEGIN;
INSERT INTO auth.users (id,email) VALUES
('00000000-0000-0000-0000-000000000201','anomaly-member@example.invalid'),
('00000000-0000-0000-0000-000000000202','anomaly-staff@example.invalid');
INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role) VALUES
('00000000-0000-0000-0000-000000000201','anomalymember','ANOM201','Test Member','Member','anomaly-member@example.invalid','Misdinar_Aktif'),
('00000000-0000-0000-0000-000000000202','anomalystaff','ANOM202','Test Staff','Staff','anomaly-staff@example.invalid','Administrator');
UPDATE public.users SET status='Active' where nickname in ('anomalymember','anomalystaff');
INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft) VALUES
('00000000-0000-0000-0000-000000000203','Test Anomaly','Mingguan','2026-09-06',false);
INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES
('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000201',2);
INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp,is_anomaly,anomaly_reason) VALUES
('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000202','tugas','2026-09-06 08:00:00+07',true,'MyID tidak cocok');
DO $$
DECLARE result jsonb; v_scan_id uuid;
BEGIN
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000201','2026-09-07 00:00:00+07');
  IF result->>'hadir_tugas' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'unreviewed identity mismatch counted as attendance: %', result;
  END IF;
  IF result->>'final' IS DISTINCT FROM 'false' OR result->>'poin' IS NOT NULL OR result->>'kondisi' IS NOT NULL THEN
    RAISE EXCEPTION 'pending review must not produce a final score or absence: %', result;
  END IF;
  SELECT id INTO v_scan_id FROM public.scan_records WHERE user_id='00000000-0000-0000-0000-000000000201';
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}',true);
  BEGIN
    result := public.review_scan_anomaly(v_scan_id,'approved','Bukti diperiksa');
    RAISE EXCEPTION 'member must not review';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}',true);
  result := public.review_scan_anomaly(v_scan_id,'approved','Bukti diperiksa');
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approval failed: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000201','2026-09-07 00:00:00+07');
  IF result->>'hadir_tugas' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approved attendance missing: %',result; END IF;
  result := public.review_scan_anomaly(v_scan_id,'rejected','Kartu tidak sesuai');
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'rejection failed: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000201','2026-09-07 00:00:00+07');
  IF result->>'hadir_tugas' IS DISTINCT FROM 'false' OR result->>'kondisi' IS DISTINCT FROM 'K6' THEN RAISE EXCEPTION 'rejected scan counted: %',result; END IF;
  IF (SELECT count(*) FROM public.scan_anomaly_reviews WHERE scan_anomaly_reviews.scan_id=v_scan_id) <> 2 THEN
    RAISE EXCEPTION 'review history missing';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    UPDATE public.scan_records SET anomaly_review_status='approved'
      WHERE user_id='00000000-0000-0000-0000-000000000201';
    RAISE EXCEPTION 'direct review bypass succeeded';
  EXCEPTION WHEN insufficient_privilege THEN null; WHEN raise_exception THEN
    IF SQLERRM <> 'Anomaly review must use review_scan_anomaly' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM public.scan_records WHERE user_id='00000000-0000-0000-0000-000000000201';
    RAISE EXCEPTION 'anomaly deletion succeeded';
  EXCEPTION WHEN insufficient_privilege THEN null; WHEN raise_exception THEN
    IF SQLERRM <> 'Anomaly records cannot be deleted' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
ROLLBACK;

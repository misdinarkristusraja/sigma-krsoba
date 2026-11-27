BEGIN;
INSERT INTO auth.users (id,email) VALUES
('00000000-0000-0000-0000-000000000101','test-rekap-member@example.invalid'),
('00000000-0000-0000-0000-000000000102','test-rekap-staff@example.invalid'),
('00000000-0000-0000-0000-000000000108','test-rekap-admin@example.invalid');
INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role) VALUES
('00000000-0000-0000-0000-000000000101','rekapmember','REKAP101','Test Member','Member','test-rekap-member@example.invalid','Misdinar_Aktif'),
('00000000-0000-0000-0000-000000000102','rekapstaff','REKAP102','Test Staff','Staff','test-rekap-staff@example.invalid','Pengurus'),
('00000000-0000-0000-0000-000000000108','rekapadmin','REKAP108','Test Admin','Admin','test-rekap-admin@example.invalid','Administrator');
UPDATE public.users SET status='Active' WHERE id IN ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000102');
INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft) VALUES
('00000000-0000-0000-0000-000000000103','First Mass','Mingguan','2026-09-06',false),
('00000000-0000-0000-0000-000000000104','Second Mass','Misa_Khusus','2026-09-06',false),
('00000000-0000-0000-0000-000000000107','Daily Mass','Misa_Harian','2026-09-06',false);
INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES
('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000101',2),
('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101',2);
INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp) VALUES
('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','latihan','2026-09-04 19:00:00+07'),
('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','tugas','2026-09-06 08:00:00+07'),
('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000107','00000000-0000-0000-0000-000000000102','tugas','2026-09-06 07:00:00+07');
DO $$ DECLARE result jsonb; score integer; week_count integer; BEGIN
  IF EXISTS (SELECT 1 FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000107') THEN
    RAISE EXCEPTION 'daily mass must remain in its separate recap';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000103' AND user_id='00000000-0000-0000-0000-000000000101' AND is_hadir_latihan) THEN
    RAISE EXCEPTION 'event recap not refreshed automatically after scan';
  END IF;
  UPDATE public.events SET min_sesi_latihan=2 WHERE id='00000000-0000-0000-0000-000000000103';
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000101','2026-09-03 12:00:00+07');
  IF result->>'hadir_latihan' IS DISTINCT FROM 'false' OR result->>'hadir_tugas' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'future scans included: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'kondisi' IS DISTINCT FROM 'K2a' OR result->>'week_start' IS DISTINCT FROM '2026-09-05' OR result->>'sessions_required' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Friday rehearsal not matched to event: %',result; END IF;
  IF result->>'is_walk_in' IS DISTINCT FROM 'false' OR result->>'is_swap_pengganti' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'participant classification missing: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-06 23:58:00+07');
  IF result->>'kondisi' IS NOT NULL OR result->>'final' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'unrelated event finalized early: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-06 23:59:00+07');
  IF result->>'kondisi' IS DISTINCT FROM 'K6' OR result->>'final' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'event did not close at 23:59 WIB: %',result; END IF;
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'kondisi' IS DISTINCT FROM 'K6' THEN RAISE EXCEPTION 'absence not finalized: %',result; END IF;
  UPDATE public.events SET min_sesi_latihan=2 WHERE id='00000000-0000-0000-0000-000000000104';
  INSERT INTO public.event_latihan(id,event_id,tanggal) VALUES
  ('00000000-0000-0000-0000-000000000105','00000000-0000-0000-0000-000000000104','2026-06-01'),
  ('00000000-0000-0000-0000-000000000106','00000000-0000-0000-0000-000000000104','2026-08-01'),
  ('00000000-0000-0000-0000-000000000109','00000000-0000-0000-0000-000000000103','2026-08-02');
  INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp,latihan_id) VALUES
  ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000102','latihan','2026-06-01 19:00:00+07','00000000-0000-0000-0000-000000000105');
  INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp) VALUES
  ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000102','latihan','2026-06-01 19:05:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'hadir_latihan' IS DISTINCT FROM 'false' OR result->>'sessions_attended' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'unidentified scan must not count as another session: %',result; END IF;
  INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp,latihan_id) VALUES
  ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000102','latihan','2026-08-02 19:00:00+07','00000000-0000-0000-0000-000000000109');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'sessions_attended' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'session from another event counted: %',result; END IF;
  INSERT INTO public.event_latihan_attendance(user_id,latihan_id,hadir,marked_by,marked_at) VALUES
  ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000106',true,'00000000-0000-0000-0000-000000000102','2026-08-01 19:00:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'hadir_latihan' IS DISTINCT FROM 'true' OR result->>'sessions_attended' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'early sessions not counted: %',result; END IF;
  INSERT INTO public.event_latihan_attendance(user_id,latihan_id,hadir,marked_by,marked_at) VALUES
  ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000105',false,'00000000-0000-0000-0000-000000000102','2026-08-02 19:00:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000101','2026-09-07 00:00:00+07');
  IF result->>'sessions_attended' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'corrected absence ignored: %',result; END IF;
  PERFORM public.refresh_event_rekap('00000000-0000-0000-0000-000000000103');
  PERFORM public.refresh_event_rekap('00000000-0000-0000-0000-000000000104');
  PERFORM public.refresh_event_rekap('00000000-0000-0000-0000-000000000103');
  IF (SELECT count(*) FROM public.rekap_poin_acara WHERE user_id='00000000-0000-0000-0000-000000000101') <> 2 THEN
    RAISE EXCEPTION 'two events must remain distinct and refresh must be idempotent';
  END IF;
  SELECT total_poin, minggu_count INTO score, week_count FROM public.get_leaderboard(NULL,NULL)
    WHERE user_id='00000000-0000-0000-0000-000000000101';
  IF score IS DISTINCT FROM 3 OR week_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'leaderboard should sum event points and count distinct weeks: %, %',score,week_count;
  END IF;
  SELECT total_poin INTO score FROM public.get_leaderboard('2026-09-06','2026-09-06')
    WHERE user_id='00000000-0000-0000-0000-000000000101';
  IF score IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'leaderboard must filter by event date: %',score; END IF;
  INSERT INTO public.streaks(user_id,current_streak,longest_streak) VALUES
    ('00000000-0000-0000-0000-000000000101',0,20)
    ON CONFLICT (user_id) DO UPDATE SET longest_streak=20;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}',true);
  PERFORM public.recalculate_streaks();
  IF (SELECT longest_streak FROM public.streaks WHERE user_id='00000000-0000-0000-0000-000000000101') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'event results in the same week must count as one streak week';
  END IF;
  UPDATE public.rekap_poin_acara SET is_final=false WHERE event_id='00000000-0000-0000-0000-000000000103';
  PERFORM public.run_event_rekap_closing();
  IF NOT (SELECT is_final FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000103' AND user_id='00000000-0000-0000-0000-000000000101') THEN
    RAISE EXCEPTION 'past event was not finalized';
  END IF;
  INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES
    ('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000102',3);
  PERFORM public.refresh_event_rekap('00000000-0000-0000-0000-000000000104');
  DELETE FROM public.assignments WHERE event_id='00000000-0000-0000-0000-000000000104' AND user_id='00000000-0000-0000-0000-000000000102';
  PERFORM public.refresh_event_rekap('00000000-0000-0000-0000-000000000104');
  IF EXISTS (SELECT 1 FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000104' AND user_id='00000000-0000-0000-0000-000000000102') THEN
    RAISE EXCEPTION 'removed assignment left a stale event recap';
  END IF;
  DELETE FROM public.rekap_poin_acara WHERE event_id IN ('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000104');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}',true);
  result := public.admin_recalc_rekap();
  IF result->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'member could recalculate all event data'; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000108","role":"authenticated"}',true);
  result := public.admin_recalc_rekap();
  IF result->>'ok' IS DISTINCT FROM 'true' OR (SELECT count(*) FROM public.rekap_poin_acara WHERE user_id='00000000-0000-0000-0000-000000000101') <> 2 THEN
    RAISE EXCEPTION 'admin recalculation did not rebuild event results: %',result;
  END IF;
  IF (result->>'unlinked_scans')::integer < 2 THEN RAISE EXCEPTION 'ambiguous and mismatched session scans must be reported: %',result; END IF;
END $$;
ROLLBACK;

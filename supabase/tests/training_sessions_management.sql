BEGIN;
INSERT INTO auth.users(id,email) VALUES
('00000000-0000-0000-0000-000000000301','sessions-staff@example.invalid'),
('00000000-0000-0000-0000-000000000302','sessions-member@example.invalid');
INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role,status) VALUES
('00000000-0000-0000-0000-000000000301','sessionsstaff','SESS301','Test Staff','Staff','sessions-staff@example.invalid','Pengurus','Active'),
('00000000-0000-0000-0000-000000000302','sessionsmember','SESS302','Test Member','Member','sessions-member@example.invalid','Misdinar_Aktif','Active');
INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft) VALUES
('00000000-0000-0000-0000-000000000303','Test Weekly','Mingguan','2026-09-06',false);
DO $$
DECLARE result jsonb; sid uuid; second_sid uuid; expected jsonb;
BEGIN
  expected := '[]'::jsonb;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000302","role":"authenticated"}',true);
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303','[]'::jsonb, expected);
  IF result->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'member can edit sessions: %',result; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000301","role":"authenticated"}',true);
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303',
    '[{"tanggal":"2026-09-04","jam":"19:00"},{"tanggal":"2026-09-04","jam":"19.00"}]'::jsonb, expected);
  IF result->>'error' IS DISTINCT FROM 'DUPLICATE_SESSION' THEN RAISE EXCEPTION 'duplicate sessions accepted: %',result; END IF;
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303',
    '[{"tanggal":"2026-09-04","jam":"19:00","lokasi":"Gereja"},{"tanggal":"2026-09-05","jam":"08:00","lokasi":"Aula"}]'::jsonb, expected);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'save failed: %',result; END IF;
  IF (SELECT count(*) FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303') <> 2 THEN RAISE EXCEPTION 'sessions missing'; END IF;
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303','[]'::jsonb,'[]'::jsonb);
  IF result->>'error' IS DISTINCT FROM 'STALE_SESSIONS' THEN RAISE EXCEPTION 'stale editor accepted: %',result; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'tanggal',tanggal,'jam',jam,'lokasi',lokasi,'catatan',catatan) ORDER BY id),'[]'::jsonb) INTO expected FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303';
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303',
    '[{"tanggal":"2026-09-04","jam":"19:00"},{"tanggal":"2026-09-05","jam":""}]'::jsonb, expected);
  IF result->>'error' IS DISTINCT FROM 'INVALID_SESSION' OR (SELECT count(*) FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303') <> 2 THEN
    RAISE EXCEPTION 'invalid update changed session data: %',result;
  END IF;
  SELECT id INTO sid FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303' AND tanggal='2026-09-04';
  SELECT id INTO second_sid FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303' AND tanggal='2026-09-05';
  INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES ('00000000-0000-0000-0000-000000000303','00000000-0000-0000-0000-000000000302',2);
  INSERT INTO public.event_latihan_attendance(latihan_id,user_id,hadir,marked_at) VALUES (sid,'00000000-0000-0000-0000-000000000302',true,'2026-09-04 19:00:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000303','00000000-0000-0000-0000-000000000302','2026-09-07 00:00:00+07');
  IF result->>'hadir_latihan' IS DISTINCT FROM 'true' OR result->>'sessions_required' IS DISTINCT FROM '1' OR result->>'week_start' IS DISTINCT FROM '2026-09-05' THEN RAISE EXCEPTION 'Friday session not counted for Sunday: %',result; END IF;
  INSERT INTO public.event_latihan_attendance(latihan_id,user_id,hadir,marked_at) VALUES (second_sid,'00000000-0000-0000-0000-000000000302',true,'2026-09-05 08:00:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000303','00000000-0000-0000-0000-000000000302','2026-09-07 00:00:00+07');
  IF result->>'hadir_latihan' IS DISTINCT FROM 'true' OR result->>'sessions_attended' IS DISTINCT FROM '2' OR result->>'sessions_required' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'two sessions not counted correctly: %',result; END IF;
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000303','[]'::jsonb, expected);
  IF result->>'error' IS DISTINCT FROM 'SESSION_HAS_ATTENDANCE' THEN RAISE EXCEPTION 'attendance deletion allowed: %',result; END IF;
  IF (SELECT count(*) FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000303') <> 2 THEN RAISE EXCEPTION 'failed save changed sessions'; END IF;
  UPDATE public.events SET tanggal_tugas=CURRENT_DATE+10 WHERE id='00000000-0000-0000-0000-000000000303';
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.get_public_schedule()) AS e
    WHERE e->>'id'='00000000-0000-0000-0000-000000000303' AND jsonb_array_length(e->'event_latihan')=2) THEN
    RAISE EXCEPTION 'public schedule does not include both sessions';
  END IF;
  INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft,tanpa_latihan) VALUES
    ('00000000-0000-0000-0000-000000000304','Test No Practice','Misa_Khusus','2026-09-06',false,true);
  INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES
    ('00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000302',2);
  INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,timestamp) VALUES
    ('00000000-0000-0000-0000-000000000302','00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000301','tugas','2026-09-06 08:00:00+07');
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000302','2026-09-07 00:00:00+07');
  IF result->>'sessions_required' IS DISTINCT FROM '0' OR result->>'kondisi' IS DISTINCT FROM 'K3a' THEN
    RAISE EXCEPTION 'no-training event must retain existing duty score without requiring sessions: %',result;
  END IF;
  expected := '[]'::jsonb;
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000304',
    '[{"tanggal":"2026-09-04","jam":"18:00"}]'::jsonb, expected);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'could not prepare sessions before enabling training: %',result; END IF;
  UPDATE public.events SET tanpa_latihan=false WHERE id='00000000-0000-0000-0000-000000000304';
  result := public.calculate_event_rekap('00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000302','2026-09-07 00:00:00+07');
  IF result->>'sessions_required' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'training requirement not enabled: %',result; END IF;
  SELECT id INTO sid FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000304';
  UPDATE public.event_latihan SET jam='18.00' WHERE id=sid;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'tanggal',tanggal,'jam',jam,'lokasi',lokasi,'catatan',catatan) ORDER BY id),'[]'::jsonb) INTO expected FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000304';
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000304',jsonb_build_array(jsonb_build_object('id',sid,'tanggal','2026-09-04','jam','18:00')),expected);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'legacy time rejected: %',result; END IF;
  INSERT INTO public.event_latihan_absence(latihan_id,user_id) VALUES (sid,'00000000-0000-0000-0000-000000000302');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'tanggal',tanggal,'jam',jam,'lokasi',lokasi,'catatan',catatan) ORDER BY id),'[]'::jsonb) INTO expected FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000304';
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000304','[]'::jsonb,expected);
  IF result->>'error' IS DISTINCT FROM 'SESSION_HAS_ATTENDANCE' THEN RAISE EXCEPTION 'absence could be deleted: %',result; END IF;
  INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,tanggal_latihan,latihan_times,is_draft) VALUES
    ('00000000-0000-0000-0000-000000000305','Test Generated','Misa_Khusus','2026-12-25','2026-12-01',ARRAY['18.00'],true);
  IF NOT EXISTS (SELECT 1 FROM public.event_latihan WHERE event_id='00000000-0000-0000-0000-000000000305' AND tanggal='2026-12-01' AND jam='18:00') THEN RAISE EXCEPTION 'generated session missing'; END IF;
  INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,tanggal_latihan,is_draft) VALUES
    ('00000000-0000-0000-0000-000000000306','Test Missing Time','Mingguan','2026-12-27','2026-12-26',true);
  BEGIN
    UPDATE public.events SET is_draft=false WHERE id='00000000-0000-0000-0000-000000000306';
    RAISE EXCEPTION 'publication without real sessions succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Lengkapi sesi latihan beserta jam sebelum mempublikasikan jadwal' THEN RAISE; END IF;
  END;
  INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft,min_sesi_latihan) VALUES
    ('00000000-0000-0000-0000-000000000307','Test Special','Misa_Khusus','2026-12-27',true,2);
  expected := '[]'::jsonb;
  result := public.save_training_sessions('00000000-0000-0000-0000-000000000307',
    '[{"tanggal":"2026-12-01","jam":"18:00"}]'::jsonb, expected);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'special session save failed: %',result; END IF;
  BEGIN
    UPDATE public.events SET is_draft=false WHERE id='00000000-0000-0000-0000-000000000307';
    RAISE EXCEPTION 'published special event below minimum';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Lengkapi sesi latihan beserta jam sebelum mempublikasikan jadwal' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;

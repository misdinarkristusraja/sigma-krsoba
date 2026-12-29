BEGIN;
INSERT INTO auth.users (id,email) VALUES
('00000000-0000-0000-0000-000000000091','test-latihan-staff@example.invalid'),
('00000000-0000-0000-0000-000000000092','test-latihan-member@example.invalid');
INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role) VALUES
('00000000-0000-0000-0000-000000000091','latihanstaff','LATSTF91','Test Staff','Staff','test-latihan-staff@example.invalid','Pelatih'),
('00000000-0000-0000-0000-000000000092','latihanmember','LATMBR92','Test Member','Member','test-latihan-member@example.invalid','Misdinar_Aktif');
INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft,is_misa_besar) VALUES
('00000000-0000-0000-0000-000000000093','Test Weekly Mass','Mingguan','2026-12-25',false,false),
('00000000-0000-0000-0000-000000000094','Test Major Mass','Misa_Khusus','2026-12-26',false,true);
INSERT INTO public.event_latihan(id,event_id,tanggal) VALUES
('00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000093','2026-11-01'),
('00000000-0000-0000-0000-000000000096','00000000-0000-0000-0000-000000000094','2026-11-01');
UPDATE public.users SET status='Active' WHERE nickname in ('latihanstaff','latihanmember');
UPDATE public.event_latihan SET tanggal=(now() at time zone 'Asia/Jakarta')::date,jam=to_char(now() at time zone 'Asia/Jakarta','HH24:MI') WHERE id='00000000-0000-0000-0000-000000000096';
UPDATE public.events SET tanggal_tugas=current_date+1 WHERE id='00000000-0000-0000-0000-000000000094';
DO $$
DECLARE result jsonb; count_scans int; count_attendance int;
BEGIN
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000092","role":"authenticated"}',true);
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000092',NULL);
  IF result->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'member must be forbidden: %',result; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000091","role":"authenticated"}',true);
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000094','00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000092',NULL);
  IF result->>'error' IS DISTINCT FROM 'INVALID_SESSION' THEN RAISE EXCEPTION 'wrong event accepted: %',result; END IF;
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000092','test-training-qr');
  IF result->>'error' IS DISTINCT FROM 'TRAINING_MANUAL_ONLY' THEN RAISE EXCEPTION 'weekly QR was accepted: %',result; END IF;
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000094','00000000-0000-0000-0000-000000000096','00000000-0000-0000-0000-000000000092','test-training-qr');
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'major Mass QR failed: %',result; END IF;
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000092',NULL);
  IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'scan failed: %',result; END IF;
  result := public.record_latihan_scan('00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000095','00000000-0000-0000-0000-000000000092',NULL);
  IF result->>'error' IS DISTINCT FROM 'ALREADY_RECORDED' THEN RAISE EXCEPTION 'duplicate not detected: %',result; END IF;
  SELECT count(*) INTO count_scans FROM public.scan_records WHERE user_id='00000000-0000-0000-0000-000000000092' AND event_id='00000000-0000-0000-0000-000000000093';
  SELECT count(*) INTO count_attendance FROM public.event_latihan_attendance a JOIN public.scan_records s ON s.id=a.scan_record_id WHERE a.user_id='00000000-0000-0000-0000-000000000092' AND a.latihan_id='00000000-0000-0000-0000-000000000095' AND s.scanner_user_id='00000000-0000-0000-0000-000000000091';
  IF count_scans <> 1 OR count_attendance <> 1 THEN RAISE EXCEPTION 'inconsistent rows: %, %',count_scans,count_attendance; END IF;
END $$;
ROLLBACK;

BEGIN;

DO $test$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_pic uuid := gen_random_uuid();
  v_missing uuid := gen_random_uuid();
  v_date date := date '2099-03-27';
  v_series uuid;
  v_first uuid;
  v_second uuid;
  v_first_session uuid;
  v_second_session uuid;
  v_current jsonb;
  v_result jsonb;
  v_second_time timestamptz;
  v_first_time timestamptz;
BEGIN
  INSERT INTO auth.users(id,email) VALUES
    (v_admin,'qa-paskah-admin@example.invalid'),(v_pic,'qa-paskah-pic@example.invalid'),(v_missing,'qa-paskah-missing@example.invalid');
  INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role,status) VALUES
    (v_admin,'qapaskahadmin','QAPSKADM','Pengurus Uji','Admin Uji','qa-paskah-admin@example.invalid','Pengurus','Active'),
    (v_pic,'qapaskahpic','QAPSKPIC','PIC Uji','PIC Uji','qa-paskah-pic@example.invalid','Misdinar_Aktif','Active'),
    (v_missing,'qapaskahmissing','QAPSKMISS','Absen Uji','Absen Uji','qa-paskah-missing@example.invalid','Misdinar_Aktif','Active');

  PERFORM set_config('request.jwt.claims',json_build_object('sub',v_admin,'role','authenticated')::text,true);
  v_result := public.save_major_mass_series('QA Pekan Suci','pekan_suci',jsonb_build_array(
    jsonb_build_object('name','QA Kamis Putih','date',v_date,'schedule','Jam: Slot 1: 17.00|' || v_date,'quota',2,'min_sessions',1,'color','Putih','pic_user_id',v_pic,
      'users',jsonb_build_array(v_pic,v_missing),'sessions',jsonb_build_array(jsonb_build_object('tanggal',v_date-9,'jam','18:00','shared_code','gladi','mandatory',true))),
    jsonb_build_object('name','QA Vigili','date',v_date+2,'schedule','Jam: Slot 1: 18.30|' || (v_date+2),'quota',1,'min_sessions',1,'color','Putih','pic_user_id',v_admin,
      'users',jsonb_build_array(v_pic),'sessions',jsonb_build_array(jsonb_build_object('tanggal',v_date-9,'jam','18:00','shared_code','gladi','mandatory',true)))
  ),false);
  v_series := (v_result->>'series_id')::uuid;
  v_first := (v_result->'event_ids'->>0)::uuid;
  v_second := (v_result->'event_ids'->>1)::uuid;
  SELECT id INTO STRICT v_first_session FROM public.event_latihan WHERE event_id=v_first;
  SELECT id INTO STRICT v_second_session FROM public.event_latihan WHERE event_id=v_second;
  IF EXISTS (SELECT 1 FROM public.events WHERE id IN (v_first,v_second) AND NOT is_draft) THEN RAISE EXCEPTION 'draft visibility'; END IF;
  IF public.calculate_event_rekap(v_first,v_pic,now())->>'error' <> 'EVENT_NOT_FOUND' THEN RAISE EXCEPTION 'draft included in rekap'; END IF;

  PERFORM set_config('request.jwt.claims',json_build_object('sub',v_pic,'role','authenticated')::text,true);
  IF jsonb_array_length(public.list_major_mass_work()->'events') <> 1 THEN RAISE EXCEPTION 'PIC scope'; END IF;
  v_result := public.save_training_sessions(v_second,'[]','[]');
  IF v_result->>'error' IS DISTINCT FROM 'FORBIDDEN' THEN RAISE EXCEPTION 'PIC may edit outside scope %',v_result; END IF;
  SELECT public.list_major_mass_work()->'events'->0->'sessions' INTO v_current;
  v_result := public.save_training_sessions(v_first,jsonb_set(v_current,'{0,lokasi}','"Sakristi QA"'),v_current);
  IF v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PIC edit failed %',v_result; END IF;
  BEGIN
    PERFORM public.publish_major_mass_series(v_series);
    RAISE EXCEPTION 'PIC can publish';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claims',json_build_object('sub',v_admin,'role','authenticated')::text,true);
  IF public.publish_major_mass_series(v_series) <> 2 THEN RAISE EXCEPTION 'not all events published'; END IF;
  IF EXISTS (SELECT 1 FROM public.events WHERE id IN (v_first,v_second) AND is_draft) THEN RAISE EXCEPTION 'publish failed'; END IF;

  IF public.send_schedule_reminders(v_date-9) <> 3 OR public.send_schedule_reminders(v_date-9) <> 0 THEN
    RAISE EXCEPTION 'training reminders missing or repeated';
  END IF;
  IF public.send_schedule_reminders(v_date) <> 2 THEN RAISE EXCEPTION 'duty reminders missing'; END IF;

  IF public.record_latihan_scan(v_first,v_first_session,v_pic,'QR latihan sintetis')->>'error' IS DISTINCT FROM 'SESSION_CLOSED' THEN RAISE EXCEPTION 'future QR accepted'; END IF;
  EXECUTE replace(pg_get_functiondef('public.record_latihan_scan(uuid,uuid,uuid,text)'::regprocedure),'now()',format('timestamptz %L',(v_date-9)::text||' 18:00+07'));
  v_result := public.record_latihan_scan(v_first,v_first_session,v_pic,'QR latihan sintetis');
  IF v_result->>'sessions_saved' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'shared QR did not credit both assigned sessions %',v_result; END IF;
  IF public.record_latihan_scan(v_second,v_second_session,v_pic,'QR latihan sintetis')->>'error' IS DISTINCT FROM 'ALREADY_RECORDED' THEN
    RAISE EXCEPTION 'shared QR duplicate';
  END IF;
  IF (SELECT count(*) FROM public.event_latihan_attendance a JOIN public.scan_records s ON s.id=a.scan_record_id AND s.latihan_id=a.latihan_id
      WHERE a.user_id=v_pic AND a.hadir AND s.event_id IN (v_first,v_second)) <> 2 THEN RAISE EXCEPTION 'session links missing'; END IF;

  v_first_time := (v_date + time '23:58') AT TIME ZONE 'Asia/Jakarta';
  v_second_time := (v_date + time '23:59') AT TIME ZONE 'Asia/Jakarta';
  v_result := public.calculate_event_rekap(v_first,v_missing,v_first_time);
  IF v_result->>'final' IS DISTINCT FROM 'false' OR v_result->>'kondisi' IS NOT NULL THEN RAISE EXCEPTION 'early K6 %',v_result; END IF;
  v_result := public.calculate_event_rekap(v_first,v_missing,v_second_time);
  IF v_result->>'kondisi' IS NOT NULL THEN RAISE EXCEPTION 'unconfirmed K6'; END IF;
  INSERT INTO public.scan_records(event_id,user_id,scanner_user_id,scan_type,timestamp,duty_assignment,duty_slot)
  SELECT v_first,v_pic,v_admin,'tugas',((v_date + time '17:00') AT TIME ZONE 'Asia/Jakarta'),id,1 FROM public.assignments WHERE event_id=v_first and user_id=v_pic;
  EXECUTE replace(pg_get_functiondef('public.confirm_duty(uuid,text,text)'::regprocedure),'now()',format('timestamptz %L',v_second_time));
  PERFORM set_config('request.jwt.claims',json_build_object('sub',v_pic,'role','authenticated')::text,true);
  PERFORM public.confirm_duty((select id from public.assignments where event_id=v_first and user_id=v_missing),'absent','PIC QA');
  v_result := public.calculate_event_rekap(v_first,v_missing,v_second_time);
  IF v_result->>'kondisi' IS DISTINCT FROM 'K6' THEN RAISE EXCEPTION 'missing K6 %',v_result; END IF;
  v_result := public.calculate_event_rekap(v_first,v_pic,v_second_time);
  IF v_result->>'hadir_tugas' IS DISTINCT FROM 'true' OR v_result->>'hadir_latihan' IS DISTINCT FROM 'true' OR v_result->>'kondisi' IS DISTINCT FROM 'K2a' THEN
    RAISE EXCEPTION 'full attendance not reconciled %',v_result;
  END IF;
END;
$test$;

ROLLBACK;
SELECT 'Draft, scoped PIC, publish, reminders, shared QR, K2a and K6 supported' AS verification;

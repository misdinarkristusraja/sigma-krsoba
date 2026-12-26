CREATE TABLE public.major_mass_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('natal','pekan_suci','custom')),
  created_by uuid NOT NULL REFERENCES public.users(id),
  request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(created_by,request_id)
);
ALTER TABLE public.major_mass_series ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.major_mass_series FROM PUBLIC, anon, authenticated;
ALTER TABLE public.events ADD COLUMN major_mass_series_id uuid REFERENCES public.major_mass_series(id);
CREATE INDEX ON public.events(major_mass_series_id);

ALTER TABLE public.event_latihan
  ADD COLUMN mandatory boolean NOT NULL DEFAULT false,
  ADD COLUMN shared_code text CHECK (shared_code IS NULL OR shared_code ~ '^[a-z0-9-]{1,40}$');

CREATE TABLE public.event_pic_accounts (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id)
);
ALTER TABLE public.event_pic_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_pic_accounts FROM PUBLIC, anon, authenticated;
CREATE INDEX ON public.event_pic_accounts(user_id);

CREATE FUNCTION public.can_manage_major_mass(p_event uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id=auth.uid() AND u.status::text='Active' AND NOT COALESCE(u.is_suspended,false)
      AND (u.role::text IN ('Administrator','Pengurus','Pendamping')
        OR EXISTS (SELECT 1 FROM public.event_pic_accounts p JOIN public.events e ON e.id=p.event_id
          WHERE p.event_id=p_event AND p.user_id=u.id AND e.is_misa_besar))
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_major_mass(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.major_mass_people(p_event uuid DEFAULT NULL)
RETURNS TABLE(id uuid, nama_panggilan text, eligible boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.can_manage_major_mass(p_event) THEN RAISE EXCEPTION 'Akses PIC diperlukan' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT u.id, u.nama_panggilan::text,
    u.role::text IN ('Misdinar_Aktif','Misdinar_Retired','Pengurus')
  FROM public.users u WHERE u.status::text='Active' AND NOT COALESCE(u.is_suspended,false)
  ORDER BY u.nama_panggilan, u.id;
END;
$$;

CREATE FUNCTION public.list_major_mass_work()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('organizer', public.can_manage_major_mass(),
    'events', COALESCE(jsonb_agg(jsonb_build_object(
      'id', e.id, 'name', COALESCE(e.perayaan,e.nama_event), 'series', sm.name, 'seriesId',sm.id, 'seriesType',sm.kind,
      'date', e.tanggal_tugas, 'schedule', e.draft_note, 'draft', e.is_draft,
      'version', e.updated_at, 'quota', e.jumlah_petugas, 'minSessions', e.min_sesi_latihan,
      'picId', p.user_id, 'picName', u.nama_panggilan,
      'sessions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',l.id,'tanggal',l.tanggal,'jam',l.jam,'lokasi',l.lokasi,'catatan',l.catatan,'mandatory',l.mandatory,'shared_code',l.shared_code) ORDER BY l.id),'[]'::jsonb) FROM public.event_latihan l WHERE l.event_id=e.id),
      'users', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',a.user_id,'name',member.nama_panggilan) ORDER BY a.position,a.user_id),'[]'::jsonb)
        FROM public.assignments a JOIN public.users member ON member.id=a.user_id WHERE a.event_id=e.id)
    ) ORDER BY e.tanggal_tugas,e.draft_note,e.id),'[]'::jsonb))
  FROM public.events e LEFT JOIN public.major_mass_series sm ON sm.id=e.major_mass_series_id
  LEFT JOIN public.event_pic_accounts p ON p.event_id=e.id LEFT JOIN public.users u ON u.id=p.user_id
  WHERE e.is_misa_besar AND public.can_manage_major_mass(e.id)
    AND (e.is_draft OR e.tanggal_tugas >= ((now() AT TIME ZONE 'Asia/Jakarta')::date - 30));
$$;

CREATE FUNCTION public.save_major_mass_series(p_name text,p_type text,p_slots jsonb,p_publish boolean,p_request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_series uuid; v_event uuid; v_slot jsonb; v_session jsonb;
  v_ids uuid[] := '{}'; v_pic uuid; v_min integer; v_quota integer; v_date date;
BEGIN
  IF NOT public.can_manage_major_mass() THEN RAISE EXCEPTION 'Akses pengurus diperlukan' USING ERRCODE='42501'; END IF;
  IF nullif(trim(p_name),'') IS NULL OR p_type NOT IN ('natal','pekan_suci','custom')
    OR jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Lengkapi nama dan minimal satu perayaan';
  END IF;
  IF p_publish AND p_type='pekan_suci' THEN RAISE EXCEPTION 'Tinjau draft Pekan Suci sebelum diterbitkan'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_slots) x GROUP BY x->>'schedule' HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Waktu dua perayaan bertabrakan';
  END IF;
  INSERT INTO public.major_mass_series(name,kind,created_by,request_id) VALUES(trim(p_name),p_type,auth.uid(),p_request_id)
    ON CONFLICT(created_by,request_id) DO NOTHING RETURNING id INTO v_series;
  IF v_series IS NULL THEN
    SELECT id INTO v_series FROM public.major_mass_series WHERE created_by=auth.uid() AND request_id=p_request_id;
    SELECT array_agg(id ORDER BY tanggal_tugas,draft_note,id) INTO v_ids FROM public.events WHERE major_mass_series_id=v_series;
    RETURN jsonb_build_object('series_id',v_series,'event_ids',v_ids);
  END IF;
  FOR v_slot IN SELECT value FROM jsonb_array_elements(p_slots) LOOP
    v_date := (v_slot->>'date')::date;
    v_quota := (v_slot->>'quota')::integer;
    v_min := (v_slot->>'min_sessions')::integer;
    v_pic := (v_slot->>'pic_user_id')::uuid;
    IF nullif(trim(v_slot->>'name'),'') IS NULL OR v_date IS NULL OR v_quota IS NULL OR v_quota NOT BETWEEN 1 AND 30 OR v_min IS NULL OR v_min < 1
      OR COALESCE(v_slot->>'schedule','') !~ ('^Jam: Slot 1: ([01][0-9]|2[0-3])[.][0-5][0-9][|]' || v_date::text || '$')
      OR jsonb_typeof(v_slot->'sessions') IS DISTINCT FROM 'array' OR jsonb_typeof(v_slot->'users') IS DISTINCT FROM 'array'
      OR jsonb_array_length(v_slot->'users') > v_quota THEN RAISE EXCEPTION 'Data perayaan belum lengkap'; END IF;
    IF v_pic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id=v_pic AND status::text='Active' AND NOT COALESCE(is_suspended,false))
      THEN RAISE EXCEPTION 'Akun PIC tidak aktif'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_slot->'users') x(id) LEFT JOIN public.users u ON u.id=x.id::uuid
      WHERE u.id IS NULL OR u.status::text<>'Active' OR COALESCE(u.is_suspended,false)
        OR u.role::text NOT IN ('Misdinar_Aktif','Misdinar_Retired','Pengurus'))
      THEN RAISE EXCEPTION 'Daftar petugas berisi akun yang tidak memenuhi syarat'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_slot->'sessions') x GROUP BY x->>'tanggal',replace(x->>'jam','.',':') HAVING count(*)>1)
      THEN RAISE EXCEPTION 'Sesi latihan ganda'; END IF;
    INSERT INTO public.events(nama_event,perayaan,tipe_event,tanggal_tugas,draft_note,jumlah_misa,jumlah_petugas,
      is_draft,is_misa_besar,warna_liturgi,mode_latihan,min_sesi_latihan,major_mass_series_id)
    VALUES(trim(v_slot->>'name'),trim(v_slot->>'name'),'Misa_Khusus',v_date,v_slot->>'schedule',1,v_quota,
      true,true,v_slot->>'color','terpisah',v_min,v_series)
    RETURNING id INTO v_event;
    INSERT INTO public.assignments(event_id,user_id,slot_number,position)
      SELECT v_event,id::uuid,1,pos::integer FROM jsonb_array_elements_text(v_slot->'users') WITH ORDINALITY AS users(id,pos);
    IF v_pic IS NOT NULL THEN INSERT INTO public.event_pic_accounts VALUES(v_event,v_pic); END IF;
    FOR v_session IN SELECT value FROM jsonb_array_elements(v_slot->'sessions') LOOP
      IF (v_session->>'tanggal')::date > v_date OR COALESCE(v_session->>'jam','') !~ '^([01][0-9]|2[0-3])[:.][0-5][0-9]$'
        THEN RAISE EXCEPTION 'Tanggal atau jam latihan tidak valid'; END IF;
      INSERT INTO public.event_latihan(event_id,tanggal,jam,lokasi,catatan,mandatory,shared_code)
      VALUES(v_event,(v_session->>'tanggal')::date,replace(v_session->>'jam','.',':'),nullif(v_session->>'lokasi',''),nullif(v_session->>'catatan',''),
        COALESCE((v_session->>'mandatory')::boolean,false),nullif(trim(v_session->>'shared_code'),''));
    END LOOP;
    UPDATE public.events SET tanggal_latihan=(SELECT min(tanggal) FROM public.event_latihan WHERE event_id=v_event)
      WHERE id=v_event;
    v_ids := array_append(v_ids,v_event);
  END LOOP;
  IF p_publish THEN
    UPDATE public.events SET is_draft=false,published_at=now(),published_by=auth.uid() WHERE id=ANY(v_ids);
  END IF;
  RETURN jsonb_build_object('series_id',v_series,'event_ids',v_ids);
END;
$$;

CREATE FUNCTION public.update_major_mass_draft(p_event uuid,p_version timestamptz,p_date date,p_schedule text,p_users uuid[],p_pic uuid,p_publish boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event public.events%ROWTYPE; v_organizer boolean := public.can_manage_major_mass();
BEGIN
  IF NOT public.can_manage_major_mass(p_event) THEN RAISE EXCEPTION 'Di luar penugasan PIC' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_event FROM public.events WHERE id=p_event AND is_misa_besar FOR UPDATE;
  IF NOT FOUND OR NOT v_event.is_draft THEN RAISE EXCEPTION 'Perubahan petugas dan jadwal misa hanya untuk draft'; END IF;
  IF v_event.updated_at IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Jadwal sudah berubah. Muat ulang sebelum menyimpan'; END IF;
  IF p_publish AND EXISTS (SELECT 1 FROM public.major_mass_series WHERE id=v_event.major_mass_series_id AND kind='pekan_suci') THEN
    RAISE EXCEPTION 'Terbitkan rangkaian Pekan Suci bersama-sama';
  END IF;
  IF (p_publish OR p_pic IS NOT NULL) AND NOT v_organizer THEN RAISE EXCEPTION 'Akses pengurus diperlukan' USING ERRCODE='42501'; END IF;
  IF p_users IS NULL OR p_date IS NULL OR COALESCE(p_schedule,'') !~ ('^Jam: Slot 1: ([01][0-9]|2[0-3])[.][0-5][0-9][|]' || p_date::text || '$')
    OR cardinality(p_users)>v_event.jumlah_petugas OR EXISTS (SELECT 1 FROM public.event_latihan WHERE event_id=p_event AND tanggal>p_date)
    THEN RAISE EXCEPTION 'Periksa jadwal, kuota, dan tanggal latihan'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_users) roster(member_id) LEFT JOIN public.users u ON u.id=roster.member_id
    WHERE u.id IS NULL OR u.status::text<>'Active' OR COALESCE(u.is_suspended,false)
      OR u.role::text NOT IN ('Misdinar_Aktif','Misdinar_Retired','Pengurus'))
    THEN RAISE EXCEPTION 'Petugas harus anggota aktif'; END IF;
  IF p_pic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_pic AND status::text='Active' AND NOT COALESCE(is_suspended,false))
    THEN RAISE EXCEPTION 'Akun PIC tidak aktif'; END IF;
  IF v_organizer THEN
    DELETE FROM public.event_pic_accounts WHERE event_id=p_event;
    IF p_pic IS NOT NULL THEN INSERT INTO public.event_pic_accounts VALUES (p_event,p_pic); END IF;
  END IF;
  DELETE FROM public.assignments WHERE event_id=p_event AND NOT (user_id=ANY(p_users));
  INSERT INTO public.assignments(event_id,user_id,slot_number,position)
  SELECT p_event,id,1,pos::integer FROM unnest(p_users) WITH ORDINALITY AS roster(id,pos)
  ON CONFLICT(event_id,user_id) DO UPDATE SET position=excluded.position;
  UPDATE public.events SET tanggal_tugas=p_date,draft_note=p_schedule,updated_at=clock_timestamp(),
    is_draft=NOT p_publish,published_at=CASE WHEN p_publish THEN now() END,
    published_by=CASE WHEN p_publish THEN auth.uid() END WHERE id=p_event;
END;
$$;

REVOKE ALL ON FUNCTION public.major_mass_people(uuid), public.list_major_mass_work(), public.save_major_mass_series(text,text,jsonb,boolean,uuid), public.update_major_mass_draft(uuid,timestamptz,date,text,uuid[],uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.major_mass_people(uuid), public.list_major_mass_work(), public.save_major_mass_series(text,text,jsonb,boolean,uuid), public.update_major_mass_draft(uuid,timestamptz,date,text,uuid[],uuid,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_training_sessions(p_event_id uuid, p_sessions jsonb, p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session jsonb;
  v_id uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_event public.events%ROWTYPE;
  v_current jsonb;
  v_extended boolean;
BEGIN
  IF NOT public.can_manage_major_mass(p_event_id) THEN
    RETURN jsonb_build_object('ok',false,'error','FORBIDDEN');
  END IF;
  IF jsonb_typeof(p_sessions) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_SESSIONS');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_sessions) x GROUP BY x->>'tanggal', replace(x->>'jam','.',':') HAVING count(*)>1) THEN
    RETURN jsonb_build_object('ok',false,'error','DUPLICATE_SESSION');
  END IF;
  SELECT * INTO v_event FROM public.events WHERE id=p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','EVENT_NOT_FOUND'); END IF;
  PERFORM 1 FROM public.event_latihan WHERE event_id=p_event_id ORDER BY id FOR UPDATE;
  v_extended := EXISTS(SELECT 1 FROM jsonb_array_elements(p_expected) x WHERE x ? 'mandatory');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'tanggal',tanggal,'jam',jam,'lokasi',lokasi,'catatan',catatan)
    || CASE WHEN v_extended THEN jsonb_build_object('mandatory',mandatory,'shared_code',shared_code) ELSE '{}'::jsonb END ORDER BY id),'[]'::jsonb)
    INTO v_current FROM public.event_latihan WHERE event_id=p_event_id;
  IF p_expected IS NULL OR v_current IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'error','STALE_SESSIONS');
  END IF;
  FOR v_session IN SELECT value FROM jsonb_array_elements(p_sessions) LOOP
    IF COALESCE(v_session->>'tanggal','') !~ '^\d{4}-\d{2}-\d{2}$'
       OR COALESCE(v_session->>'jam','') !~ '^([01][0-9]|2[0-3])[:.][0-5][0-9]$' THEN
      RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
    END IF;
    IF v_event.is_misa_besar AND (v_session->>'tanggal')::date > v_event.tanggal_tugas THEN
      RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
    END IF;
    IF NULLIF(v_session->>'id','') IS NOT NULL THEN
      v_id := (v_session->>'id')::uuid;
      IF v_id=ANY(v_ids) OR NOT EXISTS (SELECT 1 FROM public.event_latihan WHERE id=v_id AND event_id=p_event_id) THEN
        RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION');
      END IF;
      v_ids := array_append(v_ids,v_id);
      IF EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.id=v_id
        AND (l.tanggal IS DISTINCT FROM (v_session->>'tanggal')::date OR replace(l.jam,'.',':') IS DISTINCT FROM replace(v_session->>'jam','.',':')
          OR (v_session ? 'mandatory' AND l.mandatory IS DISTINCT FROM (v_session->>'mandatory')::boolean)
          OR (v_session ? 'shared_code' AND l.shared_code IS DISTINCT FROM NULLIF(trim(v_session->>'shared_code'),'')))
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
      INSERT INTO public.event_latihan(event_id,tanggal,jam,lokasi,catatan,mandatory,shared_code)
      VALUES (p_event_id,(v_session->>'tanggal')::date,replace(v_session->>'jam','.',':'),NULLIF(v_session->>'lokasi',''),NULLIF(v_session->>'catatan',''),
        v_event.is_misa_besar AND COALESCE((v_session->>'mandatory')::boolean,false),
        CASE WHEN v_event.major_mass_series_id IS NOT NULL THEN NULLIF(trim(v_session->>'shared_code'),'') END);
    ELSE
      UPDATE public.event_latihan SET tanggal=(v_session->>'tanggal')::date,jam=replace(v_session->>'jam','.',':'),
        lokasi=NULLIF(v_session->>'lokasi',''),catatan=NULLIF(v_session->>'catatan',''),
        mandatory=CASE WHEN v_event.is_misa_besar THEN COALESCE((v_session->>'mandatory')::boolean,mandatory) ELSE false END,
        shared_code=CASE WHEN v_event.major_mass_series_id IS NOT NULL AND v_session ? 'shared_code'
          THEN NULLIF(trim(v_session->>'shared_code'),'') ELSE shared_code END
      WHERE id=(v_session->>'id')::uuid AND event_id=p_event_id;
    END IF;
  END LOOP;
  UPDATE public.events SET
    updated_at=clock_timestamp(),
    tanggal_latihan=(SELECT tanggal FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id LIMIT 1),
    latihan_hari_alt=(SELECT tanggal FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id OFFSET 1 LIMIT 1),
    latihan_times=COALESCE(ARRAY(SELECT jam FROM public.event_latihan WHERE event_id=p_event_id ORDER BY tanggal,jam,id LIMIT 1),ARRAY[]::text[])
  WHERE id=p_event_id;
  RETURN jsonb_build_object('ok',true);
END;
$$;
CREATE TABLE public.schedule_reminder_log (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  activity_key text NOT NULL,
  activity_at timestamp NOT NULL,
  PRIMARY KEY(user_id,event_id,activity_key,activity_at)
);
ALTER TABLE public.schedule_reminder_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schedule_reminder_log FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.send_schedule_reminders(p_day date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total integer; v_activity record; v_title text; v_body text; v_type text;
BEGIN
  v_total := 0;
  FOR v_activity IN
    WITH selected AS (
      SELECT a.user_id,e.id,COALESCE(e.perayaan,e.nama_event) AS name,e.tipe_event,a.slot_number,
        e.tanggal_tugas,e.draft_note,e.tanpa_latihan
      FROM public.assignments a JOIN public.events e ON e.id=a.event_id JOIN public.users u ON u.id=a.user_id
      WHERE NOT e.is_draft AND e.status_event::text <> 'Sudah_Lewat'
        AND u.status::text='Active' AND NOT COALESCE(u.is_suspended,false)
        AND (e.tanggal_tugas BETWEEN p_day AND p_day+1 OR e.draft_note LIKE ('%|' || p_day::text || '%')
          OR EXISTS (SELECT 1 FROM public.event_latihan l WHERE l.event_id=e.id AND l.tanggal=p_day))
    ), explicit_slots AS (
      SELECT x.*, m.items[3]::date AS explicit_date, replace(m.items[2],'.',':') AS explicit_time
      FROM selected x
      LEFT JOIN LATERAL (
        SELECT items FROM regexp_matches(COALESCE(x.draft_note,''),'Slot[[:space:]]+([0-9]+):[[:space:]]*((?:[01]?[0-9]|2[0-3])[.:][0-5][0-9])(?:[|][[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2}))?','gi') AS match(items)
        WHERE items[1]::integer=x.slot_number LIMIT 1
      ) raw ON true
      CROSS JOIN LATERAL (SELECT ARRAY[raw.items[1],raw.items[2],raw.items[3]] AS items) m
    ), duties AS (
      SELECT user_id,id,name,tipe_event, 'tugas:' || slot_number AS activity_key,
        COALESCE(explicit_date, tanggal_tugas - CASE WHEN explicit_time IS NULL AND tipe_event::text IN ('Mingguan','Jumper','Sabtu_Imam') AND slot_number=1 THEN 1 ELSE 0 END) +
        COALESCE(explicit_time::time, CASE WHEN tipe_event::text IN ('Mingguan','Jumper','Sabtu_Imam')
          THEN CASE slot_number WHEN 1 THEN time '17:30' WHEN 2 THEN time '06:00' WHEN 3 THEN time '08:00' ELSE time '17:30' END ELSE time '07:00' END) AS activity_at
      FROM explicit_slots WHERE slot_number IS NOT NULL
    ), activities AS (
      SELECT * FROM duties WHERE activity_at::date=p_day
      UNION ALL
      SELECT x.user_id,x.id,x.name,x.tipe_event,'latihan:' || l.id,l.tanggal + replace(l.jam,'.',':')::time
      FROM selected x JOIN public.event_latihan l ON l.event_id=x.id AND l.tanggal=p_day
      WHERE NOT x.tanpa_latihan AND l.jam ~ '^([01]?[0-9]|2[0-3])[:.][0-5][0-9]$'
    ), logged AS (
      INSERT INTO public.schedule_reminder_log(user_id,event_id,activity_key,activity_at)
      SELECT user_id,id,activity_key,activity_at FROM activities
      ON CONFLICT DO NOTHING RETURNING *
    )
    SELECT DISTINCT a.* FROM activities a JOIN logged l
      ON l.user_id=a.user_id AND l.event_id=a.id AND l.activity_key=a.activity_key AND l.activity_at=a.activity_at
  LOOP
    IF v_activity.activity_key LIKE 'tugas:%' THEN
      v_type := 'REMINDER_TUGAS'; v_title := 'Pengingat tugas · ' || v_activity.name;
      v_body := to_char(v_activity.activity_at,'DD-MM-YYYY HH24:MI') || ' WIB. Lihat detail di Jadwal Saya.';
    ELSE
      v_type := 'REMINDER_LATIHAN'; v_title := 'Pengingat latihan · ' || v_activity.name;
      v_body := to_char(v_activity.activity_at,'DD-MM-YYYY HH24:MI') || ' WIB. ' ||
        CASE WHEN v_activity.tipe_event::text='Mingguan' THEN 'Cukup hadir satu sesi pilihan. ' ELSE '' END || 'Lihat detail di Jadwal Saya.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.notifications'::regclass AND attname='type' AND NOT attisdropped) THEN
      EXECUTE 'INSERT INTO public.notifications(user_id,type,title,body,link) VALUES($1,$2,$3,$4,$5)'
        USING v_activity.user_id,v_type,left(v_title,200),v_body,'/jadwal-saya';
    ELSE
      EXECUTE 'INSERT INTO public.notifications(user_id,tipe,judul,pesan,link_url) VALUES($1,$2,$3,$4,$5)'
        USING v_activity.user_id,v_type,left(v_title,200),v_body,'/jadwal-saya';
    END IF;
    v_total := v_total+1;
  END LOOP;
  RETURN v_total;
END;
$$;
REVOKE ALL ON FUNCTION public.send_schedule_reminders(date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.send_tomorrow_schedule_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.can_manage_major_mass() THEN RAISE EXCEPTION 'Akses pengurus diperlukan' USING ERRCODE='42501'; END IF;
  RETURN public.send_schedule_reminders((now() AT TIME ZONE 'Asia/Jakarta')::date+1);
END;
$$;
REVOKE ALL ON FUNCTION public.send_tomorrow_schedule_reminders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_tomorrow_schedule_reminders() TO authenticated;
SELECT cron.schedule('sigma-schedule-reminders', '0 11 * * *',
  $cron$SELECT public.send_schedule_reminders((now() AT TIME ZONE 'Asia/Jakarta')::date + 1)$cron$);
CREATE FUNCTION public.publish_major_mass_series(p_series uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  IF NOT public.can_manage_major_mass() THEN RAISE EXCEPTION 'Akses pengurus diperlukan' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.major_mass_series WHERE id=p_series) THEN RAISE EXCEPTION 'Rangkaian tidak ditemukan'; END IF;
  PERFORM 1 FROM public.events WHERE major_mass_series_id=p_series ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.events e WHERE e.major_mass_series_id=p_series AND e.is_draft AND
    (NOT EXISTS (SELECT 1 FROM public.event_pic_accounts p JOIN public.users u ON u.id=p.user_id
      WHERE p.event_id=e.id AND u.status::text='Active' AND NOT COALESCE(u.is_suspended,false))
    OR NOT EXISTS (SELECT 1 FROM public.assignments a WHERE a.event_id=e.id))) THEN
    RAISE EXCEPTION 'Tetapkan PIC dan petugas setiap perayaan sebelum menerbitkan rangkaian';
  END IF;
  UPDATE public.events SET is_draft=false,published_at=now(),published_by=auth.uid(),updated_at=clock_timestamp()
    WHERE major_mass_series_id=p_series AND is_draft;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_major_mass_series(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_major_mass_series(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';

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
  v_mandatory_complete boolean;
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
  , sessions AS (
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
  )
  SELECT (SELECT count(*) FROM sessions), NOT EXISTS (
    SELECT 1 FROM public.event_latihan mandatory
    WHERE mandatory.event_id=p_event_id AND mandatory.mandatory
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE session_key=mandatory.id::text)
  ) INTO v_sessions,v_mandatory_complete;
  IF v_required = 0 THEN v_sessions := 0; END IF;
  v_training := v_required > 0 AND v_sessions >= v_required AND (NOT v_event.is_misa_besar OR v_mandatory_complete);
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




CREATE OR REPLACE FUNCTION public.record_latihan_scan(
  p_event_id uuid, p_latihan_id uuid, p_user_id uuid, p_raw_qr text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_source public.event_latihan%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_target record;
  v_attendance uuid;
  v_record uuid;
  v_primary uuid;
  v_saved integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid()
    AND status::text='Active' AND NOT COALESCE(is_suspended,false)
    AND role::text IN ('Administrator','Pengurus','Pendamping','Pelatih')) THEN
    RETURN jsonb_build_object('ok',false,'error','FORBIDDEN');
  END IF;
  SELECT * INTO v_source FROM public.event_latihan WHERE id=p_latihan_id AND event_id=p_event_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION'); END IF;
  SELECT * INTO v_event FROM public.events WHERE id=p_event_id;
  IF v_event.is_draft OR v_event.tanpa_latihan THEN RETURN jsonb_build_object('ok',false,'error','INVALID_SESSION'); END IF;
  IF p_raw_qr IS NOT NULL AND NOT v_event.is_misa_besar THEN
    RETURN jsonb_build_object('ok',false,'error','TRAINING_MANUAL_ONLY');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user_id AND NOT COALESCE(is_suspended,false)) THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_MEMBER');
  END IF;

  FOR v_target IN SELECT l.id,l.event_id FROM public.event_latihan l
    JOIN public.events e ON e.id=l.event_id
    WHERE l.id=p_latihan_id OR (
      v_source.shared_code IS NOT NULL AND e.major_mass_series_id=v_event.major_mass_series_id
      AND NOT e.is_draft AND NOT e.tanpa_latihan AND e.is_misa_besar AND e.status_event::text<>'Sudah_Lewat'
      AND l.shared_code=v_source.shared_code AND l.tanggal=v_source.tanggal
      AND replace(l.jam,'.',':')=replace(v_source.jam,'.',':')
      AND EXISTS (SELECT 1 FROM public.assignments a WHERE a.event_id=l.event_id AND a.user_id=p_user_id)
    ) ORDER BY l.id
  LOOP
    INSERT INTO public.event_latihan_attendance(latihan_id,user_id,hadir,marked_by)
    VALUES(v_target.id,p_user_id,true,auth.uid()) ON CONFLICT(latihan_id,user_id) DO NOTHING RETURNING id INTO v_attendance;
    IF v_attendance IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,latihan_id,raw_qr_value)
    VALUES(p_user_id,v_target.event_id,auth.uid(),'latihan',v_target.id,p_raw_qr) RETURNING id INTO v_record;
    UPDATE public.event_latihan_attendance SET scan_record_id=v_record WHERE id=v_attendance;
    IF v_target.id=p_latihan_id THEN v_primary := v_record; END IF;
    v_saved := v_saved+1;
  END LOOP;
  IF v_saved=0 THEN RETURN jsonb_build_object('ok',false,'error','ALREADY_RECORDED'); END IF;
  RETURN jsonb_build_object('ok',true,'scan_id',v_primary,'sessions_saved',v_saved);
END;
$$;
NOTIFY pgrst, 'reload schema';

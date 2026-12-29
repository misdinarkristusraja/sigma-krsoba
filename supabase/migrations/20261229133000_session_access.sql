create function public.roster_access(eid uuid,n int) returns boolean
language sql stable security definer set search_path='' as $$
 select public.slot_access(eid,n) or (n=1 and exists(
 select from public.event_pic_accounts p join public.events e on e.id=p.event_id
 join public.users u on u.id=p.user_id where e.id=eid and e.is_misa_besar and not e.is_draft
 and e.jumlah_misa=1 and u.id=auth.uid() and u.status='Active' and not u.is_suspended))
$$;
revoke all on function public.roster_access(uuid,int) from public,anon,authenticated;
create or replace function public.pic_slots()
returns table(event_id uuid,slot integer,starts_at timestamptz,name text)
language sql stable security definer set search_path='' as $$
 select e.id,n,public.slot_start(e,n),coalesce(e.perayaan,e.nama_event)::text
 from public.events e cross join lateral generate_series(1,e.jumlah_misa) n
 where not e.is_draft and public.roster_access(e.id,n) and public.slot_start(e,n) is not null
 order by 3 desc
$$;
create or replace function public.duty_roster(p_event uuid,p_slot integer)
returns table(id uuid, name text, ordinal int, state text)
language sql stable security definer set search_path='' as $$
 select a.id,u.nama_panggilan::text,a.position,
 case when s.is_anomaly and s.anomaly_review_status is null then 'pending'
 when s.id is not null then 'present'
 when exists(select from public.swap_requests w where w.assignment_id=a.id and w.status='Replaced') then 'replaced'
 else coalesce(c.decision,'unknown') end
 from public.assignments a join public.users u on u.id=a.user_id
 left join public.duty_confirmations c on c.assignment_id=a.id
 left join lateral (select * from public.scan_records r where r.duty_assignment=a.id
   and r.anomaly_review_status is distinct from 'rejected' order by r.timestamp desc limit 1) s on true
 where a.event_id=p_event and a.slot_number=p_slot and public.roster_access(p_event,p_slot) order by a.position
$$;
create or replace function public.confirm_duty(p_id uuid,p_decision text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.assignments; e public.events; t timestamptz;
begin
 select * into a from public.assignments where id=p_id;
 if not public.roster_access(a.event_id,a.slot_number) or a.id is null then raise exception 'Bukan PIC jam ini' using errcode='42501'; end if;
 select * into e from public.events where id=a.event_id and not is_draft for update;
 t:=public.slot_start(e,a.slot_number);
 if a.user_id=auth.uid() and public.get_current_user_role()<>'Administrator' then raise exception 'Minta PIC lain memeriksa posisi Anda'; end if;
 if t is null or now()<t then raise exception 'Tunggu hingga misa dimulai'; end if;
 if exists(select from public.duty_roster(a.event_id,a.slot_number) where id=p_id and state in ('present','pending','replaced'))
   then raise exception 'Posisi sudah terisi, berubah, atau menunggu pemeriksaan'; end if;
 insert into public.duty_confirmations(assignment_id,decision,reason,actor) values(p_id,p_decision,trim(p_reason),auth.uid())
 on conflict(assignment_id) do update set decision=excluded.decision,reason=excluded.reason,actor=excluded.actor,updated_at=now();
 insert into public.duty_confirmation_history(assignment_id,decision,reason,actor) values(p_id,p_decision,trim(p_reason),auth.uid());
 perform public.refresh_event_rekap(e.id);
end $$;
create or replace function public.assign_slot_pics(p_event uuid,p_rows jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare e public.events; entry jsonb; u public.users;
begin
 select * into e from public.events where id=p_event for update;
 if e.id is null or not exists(select from public.users where id=auth.uid() and status='Active' and not is_suspended
   and (role='Administrator' or (role='Pengurus' and e.is_draft and e.published_at is null))) then raise exception 'Penetapan PIC setelah terbit memerlukan administrator' using errcode='42501'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Daftar PIC diperlukan'; end if;
 delete from public.event_pics where event_id=e.id;
 for entry in select value from jsonb_array_elements(p_rows) loop
   select * into u from public.users where id=(entry->>'account_id')::uuid and status='Active' and not is_suspended and role in ('Administrator','Pengurus','Pendamping','Pelatih');
   if not found or (entry->>'slot')::int not between 1 and 4 or exists(select from public.event_pics where event_id=e.id and slot=(entry->>'slot')::int and account_id=u.id)
     then raise exception 'Pilih akun PIC aktif yang berbeda untuk setiap posisi'; end if;
   insert into public.event_pics(event_id,slot,account_id,nama,hp,urutan)
    values(e.id,(entry->>'slot')::int,u.id,u.nama_panggilan,coalesce(u.hp_anak,u.hp_ortu),(entry->>'urutan')::int);
 end loop;
end $$;
-- Refresh Saturday positions at their own cutoff, including a Sunday parent.
create or replace function public.finalize_due_event_rekap()
returns integer language plpgsql security definer set search_path='' as $$
declare eid uuid; processed integer:=0;
begin
 for eid in
   select distinct r.event_id from public.rekap_poin_acara r join public.events e on e.id=r.event_id
   where not r.is_final and not e.is_draft
     and now()>=((public.service_date(r)+time '23:59') at time zone 'Asia/Jakarta')
     and (public.service_date(r)<date '2027-01-01' or public.service_date(r)>=(now() at time zone 'Asia/Jakarta')::date-7 or
       r.last_updated<((public.service_date(r)+time '23:59') at time zone 'Asia/Jakarta'))
 loop
   perform public.refresh_event_rekap(eid);
   processed:=processed+1;
 end loop;
 return processed;
end $$;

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

  IF p_raw_qr IS NOT NULL AND (v_source.jam IS NULL OR
     v_source.tanggal IS DISTINCT FROM (now() at time zone 'Asia/Jakarta')::date OR
     date_trunc('minute',now() at time zone 'Asia/Jakarta') NOT BETWEEN
     v_source.tanggal+replace(v_source.jam,'.',':')::time-interval '1 hour' AND
     v_source.tanggal+replace(v_source.jam,'.',':')::time+interval '3 hours') THEN
    RETURN jsonb_build_object('ok',false,'error','SESSION_CLOSED');
  END IF;
  IF v_source.tanggal>(now() at time zone 'Asia/Jakarta')::date THEN
    RETURN jsonb_build_object('ok',false,'error','FUTURE_SESSION');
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
    INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,latihan_id,input_method)
    VALUES(p_user_id,v_target.event_id,auth.uid(),'latihan',v_target.id,case when p_raw_qr is null then 'manual' else 'qr' end) RETURNING id INTO v_record;
    UPDATE public.event_latihan_attendance SET scan_record_id=v_record WHERE id=v_attendance;
    IF v_target.id=p_latihan_id THEN v_primary := v_record; END IF;
    v_saved := v_saved+1;
  END LOOP;
  IF v_saved=0 THEN RETURN jsonb_build_object('ok',false,'error','ALREADY_RECORDED'); END IF;
  RETURN jsonb_build_object('ok',true,'scan_id',v_primary,'sessions_saved',v_saved);
END;
$$;
NOTIFY pgrst, 'reload schema';

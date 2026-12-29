alter table public.event_pics add column account_id uuid references public.users(id);
alter table public.scan_records
  add column duty_slot integer check (duty_slot between 1 and 4),
  add column duty_assignment uuid references public.assignments(id) on delete restrict,
  add column input_method text check(input_method in ('qr','manual','import')),
  add column recorded_at timestamptz;
alter table public.scan_records alter column recorded_at set default now();

create table public.duty_confirmations(
 assignment_id uuid primary key references public.assignments(id) on delete restrict,
 decision text not null check(decision in ('absent','excused','unknown')),
 reason text not null check(length(trim(reason))>0),
 actor uuid not null references public.users(id),
 updated_at timestamptz not null default now()
);
alter table public.duty_confirmations enable row level security;
revoke all on public.duty_confirmations from public,anon,authenticated;

create function public.slot_start(e public.events, n integer) returns timestamptz
language plpgsql stable set search_path='' as $$
declare parts text[]; d date; t time;
begin
 if n is null or n not between 1 and e.jumlah_misa then return null; end if;
 parts:=regexp_match(e.draft_note,'Slot '||n||':[[:space:]]*([0-9]{1,2})[.:]([0-9]{2})(?:[[:space:]]*\|[[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2}))?','i');
 d:=e.tanggal_tugas;
 if parts is not null then
   d:=coalesce(parts[3]::date,d);
   t:=make_time(parts[1]::int,parts[2]::int,0);
 elsif e.draft_note ilike '%Slot %' then return null;
 elsif e.tipe_event='Mingguan' and e.jumlah_misa=4 and extract(dow from d)=0 then
   if n=1 then d:=d-1; end if;
   t:=(array[time '17:30',time '06:00',time '08:00',time '17:30'])[n];
 elsif e.tipe_event='Misa_Harian' and n=1 then t:='07:00';
 else return null;
 end if;
 return (d+t) at time zone 'Asia/Jakarta';
end $$;

create function public.slot_access(eid uuid,n int) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.users u where u.id=auth.uid() and u.status='Active' and not u.is_suspended
  and (u.role='Administrator' or (u.role in ('Pengurus','Pendamping','Pelatih') and (
    exists(select from public.event_pics p where p.event_id=eid and p.slot=n and p.account_id=u.id)
    or (n=1 and exists(select from public.event_pic_accounts p join public.events e on e.id=p.event_id
        where p.event_id=eid and p.user_id=u.id and e.is_misa_besar and e.jumlah_misa=1))))));
$$;
revoke all on function public.slot_access(uuid,int) from public,anon;
grant execute on function public.slot_access(uuid,int) to authenticated;

-- Preserve historical linkage only where one assignment identifies the slot.
update public.scan_records r set duty_slot=a.slot_number,duty_assignment=a.id
 from public.assignments a where r.scan_type='tugas' and r.event_id=a.event_id and r.user_id=a.user_id;
create unique index duty_member_once on public.scan_records(event_id,duty_slot,user_id)
 where input_method is not null and anomaly_review_status is distinct from 'rejected';
create unique index duty_position_once on public.scan_records(duty_assignment)
 where input_method is not null and anomaly_review_status is distinct from 'rejected';

create function public.record_duty(p_event uuid,p_slot integer,p_member uuid,p_method text,
 p_time timestamptz default null,p_reason text default null,p_replaced uuid default null,
 p_card text default null,p_assignment uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 e public.events; a public.assignments; person public.users; prev public.scan_records;
 start_at timestamptz; observed timestamptz; issue text; replacement boolean:=false;
 new_id uuid; member_slot integer;
begin
 if not public.slot_access(p_event,p_slot) then raise exception 'Akses khusus PIC jam ini atau administrator' using errcode='42501'; end if;
 if p_method is null or p_method not in ('qr','manual') then raise exception 'Metode tidak valid'; end if;
 select * into e from public.events where id=p_event and not is_draft for update;
 start_at:=public.slot_start(e,p_slot);
 if start_at is null then raise exception 'Periksa jadwal terbit dan jam misa'; end if;
 select * into person from public.users where id=p_member and status='Active' and not is_suspended;
 if not found then raise exception 'Anggota tidak aktif'; end if;
 observed:=case when p_method='qr' then now() else p_time end;
 if observed is null or observed>now() then raise exception 'Periksa waktu kehadiran'; end if;
 if observed not between start_at-interval '1 hour' and start_at+interval '3 hours' then
   raise exception 'Waktu di luar rentang jam misa yang dipilih';
 end if;
 if now() >= (((start_at at time zone 'Asia/Jakarta')::date+time '23:59') at time zone 'Asia/Jakarta') then
   if public.get_current_user_role()<>'Administrator' or p_method<>'manual' then raise exception 'Sudah tutup. Minta koreksi administrator.'; end if;
   issue:='Koreksi setelah penutupan';
 end if;
 if p_method='manual' and nullif(trim(p_reason),'') is null then raise exception 'Alasan manual diperlukan'; end if;
 select slot_number into member_slot from public.assignments where user_id=p_member and event_id=p_event;
 if member_slot is not null and member_slot<>p_slot then raise exception 'Anggota terjadwal pada jam lain'; end if;
 select * into a from public.assignments where event_id=p_event and slot_number=p_slot
   and user_id=coalesce(p_replaced,p_member);
 if p_replaced is not null then
   if a.id is null or p_replaced=p_member or member_slot is not null then raise exception 'Posisi pengganti tidak valid'; end if;
   replacement:=true;
   issue:='Konfirmasi penggantian';
 elsif a.id is null then
   select x.* into a from public.assignments x join public.swap_requests w on w.assignment_id=x.id
   where x.event_id=p_event and x.slot_number=p_slot and w.pengganti_id=p_member and w.status='Replaced';
   replacement:=true;
   if a.id is null then issue:='Bantuan tanpa penugasan'; end if;
 end if;
 if p_assignment is not null and p_assignment is distinct from a.id then raise exception 'Jadwal berubah. Muat ulang.'; end if;
 if exists(select from public.swap_requests w where w.assignment_id=a.id and w.status='Replaced' and w.pengganti_id is distinct from p_member)
   then raise exception 'Posisi sudah dialihkan'; end if;
 if p_method='qr' and (nullif(trim(p_card),'') is null or upper(p_card) is distinct from upper(person.myid)) then issue:='MyID tidak cocok'; end if;
 select * into prev from public.scan_records where event_id=p_event and scan_type in ('tugas','walkin_tugas')
  and (user_id=p_member or duty_assignment=a.id) and anomaly_review_status is distinct from 'rejected' limit 1;
 if found then
   if prev.user_id<>p_member or prev.duty_slot is distinct from p_slot or prev.duty_assignment is distinct from a.id then raise exception 'Periksa presensi yang sudah ada'; end if;
   return jsonb_build_object('id',prev.id,'duplicate',true,'pending',prev.is_anomaly and prev.anomaly_review_status is null);
 end if;
 insert into public.scan_records(user_id,event_id,duty_slot,duty_assignment,scanner_user_id,scan_type,
    input_method,timestamp,is_walk_in,replaced_user_id,walkin_reason,is_anomaly,anomaly_reason)
 values(p_member,p_event,p_slot,a.id,auth.uid(),(case when replacement then 'walkin_tugas' else 'tugas' end)::public.scan_type_enum,
    p_method,observed,replacement,case when replacement then a.user_id end,left(p_reason,100),issue is not null,issue)
 returning id into new_id;
 return jsonb_build_object('id',new_id,'pending',issue is not null);
end $$;
revoke all on function public.record_duty(uuid,int,uuid,text,timestamptz,text,uuid,text,uuid) from public,anon;
grant execute on function public.record_duty(uuid,int,uuid,text,timestamptz,text,uuid,text,uuid) to authenticated;
-- Existing imports pass verified IDs into the PIC directory and the same slot constraint.
do $$
declare src text:=pg_get_functiondef('public.period_import(text,jsonb)'::regprocedure);
begin
 src:=replace(src,'event_pics(event_id,slot,nama,hp,urutan) values(eid,n,member.nama_panggilan,member.hp_anak,pos)',
 'event_pics(event_id,slot,nama,hp,urutan,account_id) values(eid,n,member.nama_panggilan,member.hp_anak,pos,person)');
 src:=replace(src,'scanner_user_id,scan_type,timestamp,raw_qr_value)',
 'scanner_user_id,scan_type,timestamp,raw_qr_value,duty_slot,duty_assignment,input_method)');
 src:=replace(src,$old$scan_time,'manual:import:'||batch);$old$,
 $new$scan_time,'manual:import:'||batch,n,(select id from public.assignments where event_id=eid and user_id=person),'import');$new$);
 if src not like '%urutan,account_id%' or src not like '%duty_assignment,input_method%' then raise exception 'Periksa versi impor'; end if;
 execute src;
end $$;

create function public.duty_roster(p_event uuid,p_slot integer)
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
 where a.event_id=p_event and a.slot_number=p_slot and public.slot_access(p_event,p_slot) order by a.position
$$;

create table public.duty_confirmation_history(
 id bigint generated always as identity primary key,
 assignment_id uuid not null, decision text not null, reason text not null,
 actor uuid not null, recorded_at timestamptz not null default now());
alter table public.duty_confirmation_history enable row level security;
revoke all on public.duty_confirmation_history from public,anon,authenticated;
create function public.confirm_duty(p_id uuid,p_decision text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.assignments; e public.events; t timestamptz;
begin
 select * into a from public.assignments where id=p_id;
 if not public.slot_access(a.event_id,a.slot_number) or a.id is null then raise exception 'Bukan PIC jam ini' using errcode='42501'; end if;
 select * into e from public.events where id=a.event_id and not is_draft for update;
 t:=public.slot_start(e,a.slot_number);
 if t is null or now()<t then raise exception 'Tunggu hingga misa dimulai'; end if;
 if exists(select from public.duty_roster(a.event_id,a.slot_number) where id=p_id and state in ('present','pending','replaced'))
   then raise exception 'Posisi sudah terisi, berubah, atau menunggu pemeriksaan'; end if;
 insert into public.duty_confirmations(assignment_id,decision,reason,actor) values(p_id,p_decision,trim(p_reason),auth.uid())
 on conflict(assignment_id) do update set decision=excluded.decision,reason=excluded.reason,actor=excluded.actor,updated_at=now();
 insert into public.duty_confirmation_history(assignment_id,decision,reason,actor) values(p_id,p_decision,trim(p_reason),auth.uid());
 perform public.refresh_event_rekap(e.id);
end $$;
revoke all on function public.duty_roster(uuid,int),public.confirm_duty(uuid,text,text) from public,anon;
grant execute on function public.duty_roster(uuid,int),public.confirm_duty(uuid,text,text) to authenticated;

alter function public.calculate_event_rekap(uuid,uuid,timestamptz) rename to calculate_before_slot_confirmation;
revoke all on function public.calculate_before_slot_confirmation(uuid,uuid,timestamptz) from public,anon,authenticated;
create function public.calculate_event_rekap(p_event_id uuid,p_user_id uuid,p_as_of timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; a public.assignments; t timestamptz; decision text; closed boolean;
begin
 r:=public.calculate_before_slot_confirmation(p_event_id,p_user_id,p_as_of);
 if not (r->>'ok')::boolean then return r; end if;
 select * into a from public.assignments where event_id=p_event_id and user_id=p_user_id;
 if not found then return r; end if;
 select public.slot_start(e,a.slot_number) into t from public.events e where e.id=p_event_id;
 if (select tanggal_tugas from public.events where id=p_event_id)<date '2027-01-01' then return r; end if;
 closed:=t is not null and p_as_of>=(((t at time zone 'Asia/Jakarta')::date+time '23:59') at time zone 'Asia/Jakarta');
 if exists(select from public.scan_records where event_id=p_event_id and (user_id=p_user_id or duty_assignment=a.id)
   and timestamp<=p_as_of and is_anomaly and anomaly_review_status is null) then
   return r||jsonb_build_object('final',false,'poin',null,'kondisi',null);
 end if;
 if (r->>'hadir_tugas')::boolean then return r||jsonb_build_object('final',closed); end if;
 select h.decision into decision from public.duty_confirmation_history h
 where h.assignment_id=a.id and recorded_at<=p_as_of order by h.id desc limit 1;
 if exists(select from public.swap_requests w where w.assignment_id=a.id and w.status in ('Replaced','Approved_PIC'))
 or exists(select from public.scan_records s where s.duty_assignment=a.id and s.user_id<>p_user_id
   and s.timestamp<=p_as_of and (not s.is_anomaly or s.anomaly_review_status='approved')) then decision:='excused'; end if;
 if not closed or decision is null or decision='unknown' or exists(
   select from public.assignments other where other.event_id=p_event_id and other.slot_number=a.slot_number
   and not exists(select from public.scan_records s where s.duty_assignment=other.id and s.timestamp<=p_as_of and (not s.is_anomaly or s.anomaly_review_status='approved'))
   and not exists(select from public.duty_confirmations c where c.assignment_id=other.id and c.decision<>'unknown' and c.updated_at<=p_as_of)
   and not exists(select from public.swap_requests w where w.assignment_id=other.id and w.status in ('Approved_PIC','Replaced'))
 ) then return r||jsonb_build_object('final',false,'poin',null,'kondisi',null); end if;
 return r||jsonb_build_object('final',true,'poin',case when decision='excused' then 0 else -1 end,
    'kondisi',case when decision='excused' then 'K5' else 'K6' end);
end $$;
revoke all on function public.calculate_event_rekap(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.calculate_event_rekap(uuid,uuid,timestamptz) to service_role;

drop policy scan_insert on public.scan_records;
drop policy scan_update on public.scan_records;
drop policy scan_delete on public.scan_records;
drop policy scan_read_staff on public.scan_records;
create policy scan_activity on public.scan_records for insert to authenticated with check (
 public.is_staff_or_pelatih() and scanner_user_id=auth.uid() and acara_id is not null and event_id is null and duty_slot is null and duty_assignment is null);
create policy scan_by_slot on public.scan_records for select to authenticated using (
 public.slot_access(event_id,duty_slot) or (duty_slot is null and public.is_staff_or_pelatih() and (event_id is null or scan_type in ('latihan','walkin_latihan'))));
drop policy scan_anomaly_reviews_staff_read on public.scan_anomaly_reviews;
create policy review_for_slot on public.scan_anomaly_reviews for select to authenticated using (
 exists(select from public.scan_records r where r.id=scan_id and public.slot_access(r.event_id,r.duty_slot)));

create or replace function public.review_scan_anomaly(p_scan_id uuid,p_decision text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scan_records;
begin
 select * into r from public.scan_records where id=p_scan_id for update;
 if not found or not public.slot_access(r.event_id,r.duty_slot) then raise exception 'Akses pemeriksaan ditolak' using errcode='42501'; end if;
 if p_decision is null or p_decision not in ('approved','rejected') or nullif(trim(p_reason),'') is null
   or (not r.is_anomaly and p_decision='approved') or r.anomaly_review_status='rejected' then raise exception 'Periksa keputusan dan alasannya'; end if;
 if p_decision='approved' and r.scanner_user_id=auth.uid() and public.get_current_user_role()<>'Administrator'
   then raise exception 'Minta PIC kedua atau administrator memeriksa'; end if;
 insert into public.scan_anomaly_reviews(scan_id,reviewer_id,decision,reason) values(r.id,auth.uid(),p_decision,trim(p_reason));
 update public.scan_records set is_anomaly=true,anomaly_review_status=p_decision,
   anomaly_reason=coalesce(anomaly_reason,'Koreksi presensi') where id=r.id;
 if r.event_id is not null then perform public.refresh_event_rekap(r.event_id); end if;
 return jsonb_build_object('ok',true);
end $$;
notify pgrst,'reload schema';
create function public.pic_slots()
returns table(event_id uuid,slot integer,starts_at timestamptz,name text)
language sql stable security definer set search_path='' as $$
 select e.id,n,public.slot_start(e,n),coalesce(e.perayaan,e.nama_event)::text
 from public.events e cross join lateral generate_series(1,e.jumlah_misa) n
 where not e.is_draft and public.slot_access(e.id,n) and public.slot_start(e,n) is not null
 order by 3 desc
$$;
revoke all on function public.pic_slots() from public,anon;
grant execute on function public.pic_slots() to authenticated;

drop policy epics_write on public.event_pics;
drop policy event_pics_write on public.event_pics;
create function public.assign_slot_pics(p_event uuid,p_rows jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare e public.events; entry jsonb; u public.users;
begin
 select * into e from public.events where id=p_event for update;
 if e.id is null or not exists(select from public.users where id=auth.uid() and status='Active' and not is_suspended
   and (role='Administrator' or (role='Pengurus' and e.is_draft))) then raise exception 'Penetapan PIC setelah terbit memerlukan administrator' using errcode='42501'; end if;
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
revoke all on function public.assign_slot_pics(uuid,jsonb) from public,anon;
grant execute on function public.assign_slot_pics(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';

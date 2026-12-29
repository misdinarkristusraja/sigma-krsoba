-- One import is one draft celebration, with explicit dates for its slots.
create table if not exists public.period_imports (
  code text primary key,
  event_id uuid unique not null references public.events(id) on delete cascade,
  payload jsonb not null,
  original jsonb not null,
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now()
);
alter table public.period_imports enable row level security;
revoke all on public.period_imports from public, anon, authenticated;
revoke execute on function public.admin_reset_tugas_data() from public, anon, authenticated;

create or replace function public.import_snapshot(eid uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_array(to_jsonb(e),
   (select jsonb_agg(a order by a.id) from public.assignments a where a.event_id=e.id),
   (select jsonb_agg(p order by p.id) from public.event_pics p where p.event_id=e.id),
   (select jsonb_agg(l order by l.id) from public.event_latihan l where l.event_id=e.id))
 from public.events e where e.id=eid
$$;
revoke all on function public.import_snapshot(uuid) from public, anon, authenticated;

create or replace function public.period_import(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  batch text := btrim(p_data->>'kode');
  prev public.period_imports%rowtype;
  eid uuid;
  s jsonb;
  d date;
  anchor_date date;
  tm text;
  notes text := 'Jam: ';
  n int := 0;
  pos int;
  person uuid;
  seen uuid[] := '{}';
  stamps text[] := '{}';
  total int := 0;
  ev_type public.event_type;
  member public.users%rowtype;
  scan_time timestamptz;
  current_event public.events%rowtype;
begin
  if not exists(select from public.users where id=actor and role='Administrator' and status='Active' and not is_suspended) then
    raise exception 'Hanya administrator aktif' using errcode='42501';
  end if;
  if batch is null or batch !~ '^[A-Za-z0-9_-]{3,60}$' then raise exception 'Periksa kode impor'; end if;
  perform pg_advisory_xact_lock(20270101);
  select * into prev from public.period_imports where code=batch for update;
  if found then
    eid:=prev.event_id;
    select * into current_event from public.events where id=eid for update;
  end if;
  if p_action='cancel' then
    if eid is null then return jsonb_build_object('status','Sudah dibatalkan atau kode tidak ditemukan'); end if;
    if prev.payload<>p_data or not current_event.is_draft or public.import_snapshot(eid) is distinct from prev.original
       or exists(select from public.scan_records where event_id=eid)
       or exists(select from public.swap_requests w join public.assignments a on a.id=w.assignment_id where a.event_id=eid)
       or exists(select from public.event_latihan_attendance a join public.event_latihan l on l.id=a.latihan_id where l.event_id=eid)
    then raise exception 'Pembatalan hanya untuk draf asli yang belum digunakan'; end if;
    delete from public.events where id=eid;
    return jsonb_build_object('status','Draf dibatalkan');
  end if;
  if p_action='attendance' then
    if eid is null or current_event.is_draft then raise exception 'Pilih kode impor jadwal yang sudah terbit'; end if;
    if jsonb_typeof(p_data->'hadir') is distinct from 'array' or jsonb_array_length(p_data->'hadir') not between 1 and 120 then raise exception 'Daftar hadir diperlukan'; end if;
    for s in select value from jsonb_array_elements(p_data->'hadir') loop
      person:=(s->>'id')::uuid;
      select a.slot_number into n from public.assignments a where a.user_id=person and a.event_id=eid for update;
      if n is null or n is distinct from (s->>'slot')::int or person=any(seen)
        then raise exception 'Periksa identitas, slot atau duplikasi presensi'; end if;
      seen:=array_append(seen,person);
      d:=(prev.payload->'misa'->(n-1)->>'tanggal')::date;
      tm:=s->>'jam';
      if tm is null or tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or d is distinct from (s->>'tanggal')::date
        or current_event.draft_note is distinct from prev.original->0->>'draft_note'
        or current_event.tanggal_tugas is distinct from (prev.original->0->>'tanggal_tugas')::date
        then raise exception 'Jam atau tanggal tidak cocok dengan jadwal asli'; end if;
      scan_time:=(d+tm::time) at time zone 'Asia/Jakarta';
      if scan_time>now() then raise exception 'Presensi masa depan ditolak'; end if;
      if exists(select from public.scan_records where event_id=eid and user_id=person and scan_type in ('tugas','walkin_tugas')) then
        if exists(select from public.scan_records where event_id=eid and user_id=person and scan_type='tugas' and raw_qr_value='manual:import:'||batch and timestamp=scan_time) then continue; end if;
        raise exception 'Sudah ada presensi berbeda. Periksa riwayat.';
      end if;
      insert into public.scan_records(event_id,user_id,scanner_user_id,scan_type,timestamp,raw_qr_value)
        values(eid,person,actor,'tugas',scan_time,'manual:import:'||batch);
      total:=total+1;
    end loop;
    return jsonb_build_object('status','Presensi baru','jumlah',total);
  end if;
  if p_action is distinct from 'draft' then raise exception 'Aksi impor tidak valid'; end if;
  if eid is not null then
    if prev.payload<>p_data then raise exception 'Kode sudah dipakai untuk data lain'; end if;
    return jsonb_build_object('status','Jadwal sudah diimpor','id',eid);
  end if;
  ev_type:=(p_data->>'jenis')::public.event_type;
  if ev_type is null or ev_type not in ('Mingguan','Misa_Khusus') or coalesce(length(trim(p_data->>'nama')),0)=0
     or jsonb_typeof(p_data->'misa') is distinct from 'array' or jsonb_array_length(p_data->'misa') not between 1 and 4
    then raise exception 'Periksa nama, jenis dan jumlah misa'; end if;
  for s in select value from jsonb_array_elements(p_data->'misa') loop
    n:=n+1;
    d:=(s->>'tanggal')::date;
    tm:=s->>'jam';
    if d is null or d<date '2027-01-01' or tm is null or tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or (d::text||tm)=any(stamps) or jsonb_typeof(s->'petugas') is distinct from 'array'
       or jsonb_array_length(s->'petugas') not between 1 and 30 or jsonb_typeof(s->'pic') is distinct from 'array'
       or jsonb_array_length(s->'pic') not between 1 and 2 then raise exception 'Periksa waktu, petugas atau PIC misa %',n; end if;
    anchor_date:=greatest(anchor_date,d);
    stamps:=array_append(stamps,d::text||tm);
    notes:=notes||case when n>1 then ' | ' else '' end||'Slot '||n||': '||replace(tm,':','.')||'|'||to_char(d,'YYYY-MM-DD')||'#'||jsonb_array_length(s->'petugas');
  end loop;
  if exists(select from public.events where tanggal_tugas=anchor_date and tipe_event=ev_type
       and (ev_type='Mingguan' or lower(trim(nama_event))=lower(trim(p_data->>'nama'))))
    then raise exception 'Acara sudah ada di tanggal tersebut. Periksa draf.'; end if;
  insert into public.events(nama_event,tipe_event,tanggal_tugas,jumlah_misa,draft_note,is_draft,jumlah_petugas,tanpa_latihan)
    values(trim(p_data->>'nama'),ev_type,anchor_date,n,notes,true,jsonb_array_length(p_data->'misa'->0->'petugas'),ev_type='Misa_Khusus')
    returning id into eid;
  n:=0;
  for s in select value from jsonb_array_elements(p_data->'misa') loop
    n:=n+1;
    pos:=0;
    for person in select value::uuid from jsonb_array_elements_text(s->'petugas') loop
      pos:=pos+1;
      if person=any(seen) or not exists(select from public.users where id=person and status='Active' and status_jadwal='Siap_Bertugas' and not is_suspended and role in ('Misdinar_Aktif','Misdinar_Retired','Pengurus'))
        then raise exception 'Periksa petugas misa % urutan %',n,pos; end if;
      if exists(select from public.assignments a join public.events e on e.id=a.event_id
        where a.user_id=person and e.id<>eid and
          (position(('Slot '||a.slot_number||': '||replace(s->>'jam',':','.')||'|'||(s->>'tanggal')) in e.draft_note)>0
           or (coalesce(e.draft_note,'') not like 'Jam: %' and e.tanggal_tugas between (s->>'tanggal')::date and (s->>'tanggal')::date+1)))
        then raise exception 'Periksa benturan jadwal petugas misa % urutan %',n,pos; end if;
      seen:=array_append(seen,person);
      insert into public.assignments(event_id,user_id,slot_number,position) values(eid,person,n,pos);
      total:=total+1;
    end loop;
    pos:=0;
    for person in select value::uuid from jsonb_array_elements_text(s->'pic') loop
      pos:=pos+1;
      select * into member from public.users where id=person and status='Active' and not is_suspended and role in ('Administrator','Pengurus');
      if not found or (s->'petugas') ? person::text or (pos=2 and (s->'pic'->>0)::uuid=person)
        then raise exception 'Periksa PIC misa %',n; end if;
      insert into public.event_pics(event_id,slot,nama,hp,urutan) values(eid,n,member.nama_panggilan,member.hp_anak,pos);
    end loop;
  end loop;
  insert into public.period_imports values(batch,eid,p_data,public.import_snapshot(eid),actor,now());
  return jsonb_build_object('status','Draf dibuat','jumlah',total,'id',eid);
end $$;
revoke all on function public.period_import(text,jsonb) from public,anon;
grant execute on function public.period_import(text,jsonb) to authenticated;
create or replace function public.service_date(r public.rekap_poin_acara)
returns date language sql stable set search_path='' as $$
  select coalesce(
    substring(e.draft_note from ('Slot ' || a.slot_number || ': [0-9]{2}[.:][0-9]{2}\|([0-9]{4}-[0-9]{2}-[0-9]{2})'))::date,
    case when a.slot_number=1 and e.tipe_event='Mingguan' and e.jumlah_misa=4
      and extract(dow from e.tanggal_tugas)=0 then e.tanggal_tugas-1 else e.tanggal_tugas end)
  from public.events e left join public.assignments a on a.event_id=e.id and a.user_id=r.user_id
  where e.id=r.event_id
$$;
revoke all on function public.service_date(public.rekap_poin_acara) from public,anon;
grant execute on function public.service_date(public.rekap_poin_acara) to authenticated;
notify pgrst,'reload schema';

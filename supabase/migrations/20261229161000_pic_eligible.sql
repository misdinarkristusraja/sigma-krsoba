create or replace function public.major_mass_people(p_event uuid default null)
returns table(id uuid,nama_panggilan text,eligible boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.can_manage_major_mass(p_event) then raise exception 'Akses PIC diperlukan' using errcode='42501'; end if;
  return query
  select u.id, u.nama_panggilan::text,
    (u.role in ('Misdinar_Aktif','Pengurus') and u.status_jadwal='Siap_Bertugas'
     and not exists(select from public.duty_leave l where l.user_id=u.id and e.tanggal_tugas between l.starts and l.ends)
     and not exists(select from public.assignments a join public.events x on x.id=a.event_id
       where a.user_id=u.id and x.id<>p_event and coalesce((public.slot_start(x,a.slot_number) at time zone 'Asia/Jakarta')::date,x.tanggal_tugas)=e.tanggal_tugas)
     and (e.major_mass_series_id is null or (select count(*) from public.assignments a join public.events x on x.id=a.event_id
       where a.user_id=u.id and x.major_mass_series_id=e.major_mass_series_id and x.id<>p_event)<2))
  from public.users u left join public.events e on e.id=p_event
  where u.status='Active' and not coalesce(u.is_suspended,false)
  order by u.nama_panggilan,u.id;
end $$;

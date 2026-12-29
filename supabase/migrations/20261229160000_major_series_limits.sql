-- Serialize changes for each participant. Check the final state after a PIC
-- changes a roster and its date together in update_major_mass_draft.
create or replace function public.check_series_duties()
returns trigger language plpgsql security definer set search_path='' as $$
declare eid uuid; who uuid; series uuid; d date; n int;
begin
  if tg_table_name='assignments' then eid:=new.event_id; who:=new.user_id;
  else eid:=new.id; end if;
  select major_mass_series_id into series from public.events where id=eid;
  for who,d in
    select a.user_id,coalesce((public.slot_start(e,a.slot_number) at time zone 'Asia/Jakarta')::date,e.tanggal_tugas)
    from public.assignments a join public.events e on e.id=a.event_id
    where a.event_id=eid and (who is null or a.user_id=who) order by a.user_id
  loop
    perform 1 from public.users where id=who for update;
    if exists(select from public.assignments x join public.events y on y.id=x.event_id
      where x.user_id=who and x.event_id<>eid and (series is not null or y.major_mass_series_id is not null)
        and coalesce((public.slot_start(y,x.slot_number) at time zone 'Asia/Jakarta')::date,y.tanggal_tugas)=d)
      then raise exception 'Petugas sudah bertugas pada tanggal misa besar yang sama'; end if;
    if series is not null then
      select count(*) into n from public.assignments x join public.events y on y.id=x.event_id
        where x.user_id=who and y.major_mass_series_id=series;
      if n>2 then raise exception 'Maksimal dua tugas per anggota dalam satu rangkaian'; end if;
    end if;
  end loop;
  return null;
end $$;
revoke all on function public.check_series_duties() from public,anon,authenticated;
create constraint trigger check_series_assignments after insert or update of event_id,user_id,slot_number on public.assignments
  deferrable initially deferred for each row execute function public.check_series_duties();
create constraint trigger check_series_dates after update of tanggal_tugas,draft_note,major_mass_series_id on public.events
  deferrable initially deferred for each row execute function public.check_series_duties();

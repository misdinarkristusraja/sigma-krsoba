-- Evidence belongs to the original assignment and service time.
create function public.guard_recorded_duty() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='events' then
   if exists(select from public.scan_records r where r.event_id=old.id and r.duty_slot is not null
     and public.slot_start(old,r.duty_slot) is distinct from public.slot_start(new,r.duty_slot))
   or exists(select from public.assignments a join public.duty_confirmations c on a.id=c.assignment_id
     where a.event_id=old.id and public.slot_start(old,a.slot_number) is distinct from public.slot_start(new,a.slot_number))
   then raise exception 'Jam misa sudah memiliki bukti presensi atau keputusan PIC'; end if;
 elsif (new.user_id,new.event_id,new.slot_number) is distinct from (old.user_id,old.event_id,old.slot_number)
   and (exists(select from public.scan_records where duty_assignment=old.id)
     or exists(select from public.duty_confirmations where assignment_id=old.id))
 then raise exception 'Penugasan dengan bukti presensi tidak dapat dipindah'; end if;
 return new;
end $$;
revoke all on function public.guard_recorded_duty() from public,anon,authenticated;
create trigger lock_recorded_assignment before update of event_id,user_id,slot_number on public.assignments
 for each row execute function public.guard_recorded_duty();
create trigger lock_recorded_time before update of draft_note,tanggal_tugas,jumlah_misa,tipe_event on public.events
 for each row execute function public.guard_recorded_duty();

-- Staff may record refusals, but cannot assert somebody else's transport.
create function public.check_daily_optin() returns trigger language plpgsql set search_path='' as $$
begin
 if auth.uid() is null then return new; end if;
 if new.user_id=auth.uid() then
  if not public.leave_open(make_date(new.tahun,new.bulan,1),make_date(new.tahun,new.bulan,1),(now() at time zone 'Asia/Jakarta')::date)
  then raise exception 'Pengisian hanya tanggal 10–20 WIB untuk bulan berikutnya'; end if;
 elsif new.transport_confirmed then raise exception 'Transport harus dikonfirmasi anggota'; end if;
 if new.status<>'Bisa' then new.transport_confirmed:=false; end if;
 return new;
end $$;
create trigger check_daily_optin before insert or update on public.misa_harian_availability
 for each row execute function public.check_daily_optin();

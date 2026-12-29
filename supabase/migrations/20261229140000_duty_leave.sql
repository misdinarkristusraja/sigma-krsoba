create table public.duty_leave(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references public.users(id) on delete cascade,
 starts date not null, ends date not null check(ends>=starts),
 category text not null check(category in ('Pendidikan','Kesehatan','Keluarga penting')),
 unique(user_id,starts,ends)
);
alter table public.duty_leave enable row level security;
revoke all on public.duty_leave from public,anon,authenticated;
grant select(id,user_id,starts,ends),insert(starts,ends,category),delete on public.duty_leave to authenticated;
create policy dates on public.duty_leave for select to authenticated using(user_id=auth.uid() or public.is_staff_or_pelatih());
create function public.leave_open(d date, until_day date, today date) returns boolean language sql immutable set search_path='' as $$
 select extract(day from today) between 10 and 20 and d>=date_trunc('month',today::timestamp)+interval '1 month'
 and until_day<date_trunc('month',today::timestamp)+interval '2 months' and until_day>=d
$$;
create policy request_leave on public.duty_leave for insert to authenticated with check(user_id=auth.uid() and
 public.leave_open(starts,ends,(now() at time zone 'Asia/Jakarta')::date));
create policy cancel_leave on public.duty_leave for delete to authenticated using(user_id=auth.uid() and
 public.leave_open(starts,ends,(now() at time zone 'Asia/Jakarta')::date));
alter table public.misa_harian_availability add column transport_confirmed boolean not null default false;
create function public.guard_duty_availability() returns trigger language plpgsql security definer set search_path='' as $$
declare e public.events; d date; uid uuid; n int;
begin
 if tg_table_name='duty_leave' then
   perform 1 from public.users where id=new.user_id for update;
   if exists(select from public.assignments a join public.events x on x.id=a.event_id
     where a.user_id=new.user_id and coalesce((public.slot_start(x,a.slot_number) at time zone 'Asia/Jakarta')::date,x.tanggal_tugas) between new.starts and new.ends)
   then raise exception 'Sudah ada jadwal pada rentang ini. Hubungi koordinator.'; end if;
   return new;
 end if;
 if tg_table_name='events' then
   e:=new;
 else
   select * into e from public.events where id=new.event_id;
   uid:=new.user_id; n:=new.slot_number;
 end if;
 if e.tanggal_tugas < date '2027-01-01' then return new; end if;
 for uid,n in select user_id,slot_number from public.assignments where event_id=e.id and tg_table_name='events'
   union all select uid,n where tg_table_name='assignments'
   order by 1
 loop
   d:=coalesce((public.slot_start(e,n) at time zone 'Asia/Jakarta')::date,e.tanggal_tugas);
   perform 1 from public.users where id=uid and status='Active' and not is_suspended
     and role in ('Pengurus','Misdinar_Aktif') and status_jadwal='Siap_Bertugas' for update;
   if not found or exists(select from public.duty_leave l where l.user_id=uid and d between starts and ends)
     then raise exception 'Anggota sedang cuti atau belum siap bertugas'; end if;
   if e.tipe_event='Misa_Harian' and not exists(select from public.misa_harian_availability a
     where a.user_id=uid and a.tahun=extract(year from d) and a.bulan=extract(month from d)
     and a.status='Bisa' and a.transport_confirmed and not (d::text=any(coalesce(a.tanggal_tidak_bisa,'{}'))))
     then raise exception 'Kesediaan atau transport Misa Harian belum dikonfirmasi'; end if;
 end loop;
 return new;
end $$;
create trigger validate_leave before insert on public.duty_leave for each row execute function public.guard_duty_availability();
create trigger validate_duty before insert or update of user_id,event_id,slot_number on public.assignments for each row execute function public.guard_duty_availability();
create trigger validate_publication before update of is_draft,draft_note,tanggal_tugas on public.events for each row when(not new.is_draft) execute function public.guard_duty_availability();
revoke all on function public.guard_duty_availability() from public,anon,authenticated;
notify pgrst,'reload schema';

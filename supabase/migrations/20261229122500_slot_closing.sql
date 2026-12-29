-- Refresh Saturday positions at their own cutoff, including a Sunday parent.
create or replace function public.finalize_due_event_rekap()
returns integer language plpgsql security definer set search_path='' as $$
declare eid uuid; processed integer:=0;
begin
 for eid in
   select distinct r.event_id from public.rekap_poin_acara r join public.events e on e.id=r.event_id
   where not r.is_final and not e.is_draft
     and now()>=((public.service_date(r)+time '23:59') at time zone 'Asia/Jakarta')
     and (public.service_date(r)>=(now() at time zone 'Asia/Jakarta')::date-7 or
       r.last_updated<((public.service_date(r)+time '23:59') at time zone 'Asia/Jakarta'))
 loop
   perform public.refresh_event_rekap(eid);
   processed:=processed+1;
 end loop;
 return processed;
end $$;

-- Keep unresolved replacements from causing a penalty for the original member.
create function public.refresh_slot_after_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.duty_assignment is not null and new.event_id is not null then
   perform public.refresh_event_rekap(new.event_id);
 end if;
 return new;
end $$;
create trigger refresh_slot_after_review after insert or update of anomaly_review_status
 on public.scan_records for each row execute function public.refresh_slot_after_review();

-- Direct table writes must never bypass the slot checks through another permissive policy.
revoke update,delete on public.scan_records from authenticated,anon;
revoke insert,update,delete on public.event_pics from authenticated,anon;
revoke all on function public.refresh_slot_after_review() from public,anon,authenticated;
notify pgrst,'reload schema';

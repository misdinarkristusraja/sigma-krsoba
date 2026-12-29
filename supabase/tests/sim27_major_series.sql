-- Only for the SIM27 Preview fixtures. No permanent scans or publications.
begin;
do $qa$
declare sid uuid; who uuid; eid uuid; rec record; r jsonb; n int:=0; t timestamptz;
begin
 select id into strict sid from major_mass_series where name='[SIM27] Pekan Suci 2027';
 perform set_config('request.jwt.claim.sub',(select id::text from users where nickname='qa_pengurus'),true);
 set constraints all immediate;
 select a.user_id,e.id into who,eid from events e join assignments a on a.event_id=e.id where major_mass_series_id=sid limit 1;
 begin
 insert into assignments(event_id,user_id,position,slot_number)
 select e.id,who,25,1 from events e where major_mass_series_id=sid and e.id<>eid and e.tanggal_tugas=(select tanggal_tugas from events where id=eid) limit 1;
 raise exception 'same day accepted';
 exception when raise_exception then if sqlerrm not like 'Petugas sudah bertugas%' then raise;end if;end;
 select a.user_id into who from assignments a join events e on e.id=a.event_id where major_mass_series_id=sid group by 1 having count(*)=2 limit 1;
 begin
 insert into assignments(event_id,user_id,position,slot_number)
 select e.id,who,25,1 from events e where major_mass_series_id=sid and e.tanggal_tugas not in (select x.tanggal_tugas from events x join assignments a on x.id=a.event_id where a.user_id=who) limit 1;
 raise exception 'third duty accepted';
 exception when raise_exception then if sqlerrm not like 'Maksimal dua%' then raise;end if;end;
 perform public.publish_major_mass_series(sid);
 execute replace(replace(pg_get_functiondef('public.record_latihan_scan(uuid,uuid,uuid,text)'::regprocedure),'public.record_latihan_scan(', 'pg_temp.qa_training('),'now()', 'current_setting(''sim.test_time'')::timestamptz');
 execute replace(replace(pg_get_functiondef('public.record_duty(uuid,integer,uuid,text,timestamptz,text,uuid,text,uuid)'::regprocedure),'public.record_duty(', 'pg_temp.qa_duty('),'now()', 'current_setting(''sim.test_time'')::timestamptz');
 for rec in select e.id,public.slot_start(e,1) start_at,l.id lid,l.tanggal,l.jam,p.user_id pic,a.user_id member,a.id aid
 from events e join assignments a on e.id=a.event_id join event_latihan l on l.event_id=e.id join event_pic_accounts p on p.event_id=e.id
 where major_mass_series_id=sid and a.position=1 loop
 perform set_config('request.jwt.claim.sub',rec.pic::text,true);
 t:=(rec.tanggal+replace(rec.jam,'.',':')::time) at time zone 'Asia/Jakarta';
 perform set_config('sim.test_time',t::text,true);
 r:=pg_temp.qa_training(rec.id,rec.lid,rec.member,'SIM27');
 if (r->>'ok')::boolean is not true then raise exception 'training failed %',r;end if;
 perform set_config('sim.test_time',rec.start_at::text,true);
 r:=pg_temp.qa_duty(rec.id,1,rec.member,'manual',rec.start_at,'uji',null,null,rec.aid);
 if r->>'id' is null then raise exception 'attendance failed';end if;
 r:=public.calculate_event_rekap(rec.id,rec.member,rec.start_at+interval '1 day');
 if not coalesce((r->>'hadir_tugas')::boolean and (r->>'hadir_latihan')::boolean and (r->>'final')::boolean,false) then raise exception 'recap %',r;end if;
 n:=n+1;
 end loop;
 if n<>14 then raise exception 'expected 14, got %',n;end if;
end $qa$;
select 'passed 14' as result;
rollback;

-- Run on isolated Preview only. All fixtures and the simulated clock are rolled back.
begin;
do $test$
declare
  ids uuid[]:='{}'; id1 uuid; eid uuid; aid uuid; r jsonb; sid uuid;
  when1 timestamptz:=timestamptz '2027-01-17 07:30+07';
begin
  for i in 1..6 loop
    id1:=gen_random_uuid(); ids:=array_append(ids,id1);
    insert into public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role,status,is_suspended,status_jadwal)
      values(id1,'trial'||i,'TR'||i,'Trial '||i,'P'||i,'trial'||i||'@example.invalid','Pengurus','Active',false,'Siap_Bertugas');
  end loop;
  perform set_config('request.jwt.claim.sub',ids[1]::text,true);
  insert into public.events(nama_event,tipe_event,tanggal_tugas,jumlah_misa,tanpa_latihan,draft_note)
  values('QA two','Mingguan','2027-01-17',2,true,'Jam: Slot 1: 06.00|2027-01-17#2 | Slot 2: 08.00|2027-01-17#1') returning id into eid;
  perform public.assign_slot_pics(eid,jsonb_build_array(
   jsonb_build_object('slot',1,'urutan',1,'account_id',ids[1]),
   jsonb_build_object('slot',2,'urutan',1,'account_id',ids[2]),
   jsonb_build_object('slot',2,'urutan',2,'account_id',ids[6])));
  insert into public.assignments(event_id,user_id,slot_number,position) values(eid,ids[3],1,1),(eid,ids[4],1,2),(eid,ids[5],2,1);
  update public.events set is_draft=false where id=eid;
  if (select count(*) from public.duty_roster(eid,1))<>2 or exists(select from public.duty_roster(eid,2)) then raise exception 'wrong roster'; end if;
  begin
    perform public.record_duty(eid,2,ids[5],'qr',null,null,null,'TR5');
    raise exception 'permission breach';
  exception when insufficient_privilege then null; end;
  execute replace(pg_get_functiondef('public.record_duty(uuid,int,uuid,text,timestamptz,text,uuid,text,uuid)'::regprocedure),
    'now()', 'timestamptz ''2027-01-17 07:30+07''');
  execute replace(pg_get_functiondef('public.confirm_duty(uuid,text,text)'::regprocedure),
    'now()', 'timestamptz ''2027-01-17 07:30+07''');
  r:=public.record_duty(eid,1,ids[3],'manual',when1,'kartu tertinggal');
  if (r->>'pending')::boolean or not exists(select from public.scan_records where id=(r->>'id')::uuid and not is_walk_in and scan_type='tugas' and input_method='manual' and duty_slot=1) then raise exception 'manual misclassified'; end if;
  begin
    update public.assignments set slot_number=2 where event_id=eid and user_id=ids[3];
    raise exception 'moved recorded position';
  exception when raise_exception then if sqlerrm not like 'Penugasan dengan%' then raise; end if; end;
  begin
    update public.events set draft_note=replace(draft_note,'06.00','09.00') where id=eid;
    raise exception 'changed recorded date';
  exception when raise_exception then if sqlerrm not like 'Jam misa sudah%' then raise; end if; end;
  if not (public.record_duty(eid,1,ids[3],'qr',null,null,null,'TR3')->>'duplicate')::boolean then raise exception 'duplicate'; end if;
  select id into aid from public.assignments where event_id=eid and user_id=ids[4];
  if public.calculate_event_rekap(eid,ids[4],'2027-01-18 01:00+07')->>'kondisi' is not null then raise exception 'K6 on incomplete'; end if;
  perform public.confirm_duty(aid,'absent','PIC check');
  if public.calculate_event_rekap(eid,ids[4],'2027-01-17 23:58+07')->>'kondisi' is not null then raise exception 'early K6'; end if;
  if public.calculate_event_rekap(eid,ids[4],'2027-01-17 23:59+07')->>'kondisi' is distinct from 'K6' then raise exception 'missing K6'; end if;
  perform set_config('request.jwt.claim.sub',ids[2]::text,true);
  r:=public.record_duty(eid,2,ids[5],'qr',null,null,null,'BAD');
  sid:=(r->>'id')::uuid;
  if not (r->>'pending')::boolean then raise exception 'missed anomaly'; end if;
  perform set_config('request.jwt.claim.sub',ids[1]::text,true);
  set local role authenticated;
  if exists(select from public.scan_records where id=sid) then raise exception 'foreign slot leaked'; end if;
  if not exists(select from public.scan_records where event_id=eid and duty_slot=1) then raise exception 'own slot missing';end if;
  reset role;
  begin
    perform public.review_scan_anomaly(sid,'approved','test');
    raise exception 'review access';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',ids[6]::text,true);
  perform public.review_scan_anomaly(sid,'approved','PIC check');
  if not (public.calculate_event_rekap(eid,ids[5],'2027-01-17 23:59+07')->>'hadir_tugas')::boolean then raise exception 'approved not counted';end if;
  perform public.review_scan_anomaly(sid,'rejected','wrong member');
  if (public.calculate_event_rekap(eid,ids[5],'2027-01-17 23:59+07')->>'hadir_tugas')::boolean then raise exception 'rejected counted';end if;
  -- After closing only an administrator can enter a correction, and it needs review.
  execute replace(pg_get_functiondef('public.record_duty(uuid,int,uuid,text,timestamptz,text,uuid,text,uuid)'::regprocedure),
    '2027-01-17 07:30+07','2027-01-17 23:59+07');
  perform set_config('request.jwt.claim.sub',ids[1]::text,true);
  begin
    perform public.record_duty(eid,1,ids[4],'manual',when1,'late QA');
    raise exception 'late PIC accepted';
  exception when raise_exception then if sqlerrm not like 'Sudah tutup%' then raise;end if;end;
  update public.users set role='Administrator' where id=ids[6];
  perform set_config('request.jwt.claim.sub',ids[6]::text,true);
  r:=public.record_duty(eid,1,ids[4],'manual',when1,'correction QA');
  if (r->>'pending')::boolean is not true then raise exception 'late manual auto accepted';end if;
  if public.calculate_event_rekap(eid,ids[4],'2027-01-17 23:59+07')->>'kondisi' is not null then raise exception 'K6 during review';end if;
  perform public.review_scan_anomaly((r->>'id')::uuid,'approved','verified QA');
  if public.calculate_event_rekap(eid,ids[4],'2027-01-17 23:59+07')->>'kondisi' is distinct from 'K3a' then raise exception 'late correction failed';end if;
end $test$;
rollback;

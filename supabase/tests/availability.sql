begin;
do $$
declare u uuid:=gen_random_uuid(); eid uuid; m int;
begin
 for m in 9..21 loop
  if public.leave_open('2027-01-01','2027-01-31',make_date(2026,12,m)) is distinct from (m between 10 and 20)
    then raise exception 'wrong date %',m; end if;
 end loop;
 insert into public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role,status,is_suspended,status_jadwal,is_tarakanita)
 values(u,'testcuti','CUTI1','Test','Test','cuti@example.invalid','Pengurus','Active',false,'Siap_Bertugas',true);
 perform set_config('request.jwt.claim.sub',u::text,true);
 set local role authenticated;
 begin
   insert into public.duty_leave(starts,ends,category) values('2025-01-05','2025-01-08','Kesehatan');
   raise exception 'outside window allowed';
 exception when insufficient_privilege then null; end;
 execute 'select id,user_id,starts,ends from public.duty_leave';
 begin
   execute 'select category from public.duty_leave';
   raise exception 'reason exposed';
 exception when insufficient_privilege then null; end;
 reset role;
 perform set_config('request.jwt.claim.sub','',true);
 insert into public.events(nama_event,tipe_event,tanggal_tugas,jumlah_misa,tanpa_latihan)
 values('Test','Misa_Harian','2027-01-05',1,true) returning id into eid;
 for m in 0..5 loop
   if m=1 then insert into public.misa_harian_availability(user_id,tahun,bulan,status) values(u,2027,1,'Tidak_Bisa');
   elsif m=2 then update public.misa_harian_availability set status='Bisa' where user_id=u;
   elsif m=3 then update public.misa_harian_availability set transport_confirmed=true,tanggal_tidak_bisa=array['2027-01-05'] where user_id=u;
   elsif m=4 then update public.misa_harian_availability set tanggal_tidak_bisa='{}' where user_id=u;
    insert into public.duty_leave(user_id,starts,ends,category) values(u,'2027-01-05','2027-01-10','Pendidikan');
   elsif m=5 then delete from public.duty_leave where user_id=u; end if;
   begin
     insert into public.assignments(event_id,user_id,slot_number,position) values(eid,u,1,1);
     if m<>5 then raise exception 'accepted invalid daily %',m;end if;
   exception when raise_exception then
     if m=5 or sqlerrm not like 'Kesediaan%' and sqlerrm not like 'Anggota sedang%' then raise; end if;
   end;
 end loop;
 update public.events set is_draft=false where id=eid;
end $$;
rollback;

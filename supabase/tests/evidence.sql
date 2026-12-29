do $$ declare bad int;
begin
 select count(*) into bad from (values
 (false,true,true,true,false,false,'K1'),(true,true,true,false,false,false,'K2a'),
 (true,true,true,false,true,false,'K2b'),(true,true,false,false,false,false,'K3a'),
 (false,true,false,true,false,false,'K3b'),(true,true,false,false,true,false,'K3c'),
 (false,false,true,true,false,false,'K4a'),(true,false,true,false,false,false,'K4c'),
 (true,false,false,false,false,true,'K5'),(true,false,false,false,false,false,'K6'),
 (false,false,false,true,false,false,null)) t(a,b,c,d,e,f,expected)
 cross join lateral public.hitung_poin_kondisi(a,b,c,d,e,f) r where r.kondisi is distinct from expected;
 if bad<>0 then raise exception 'wrong evidence %',bad;end if;
end $$;

create or replace function public.hitung_poin_kondisi(
 p_dijadwalkan boolean,p_hadir_tugas boolean,p_hadir_latihan boolean,p_walk_in boolean,
 p_swap_pengganti boolean default false,p_excused boolean default false)
returns table(poin integer,kondisi varchar) language sql immutable set search_path='' as $$
 select v.points,v.code::varchar from (values
 (1,p_hadir_tugas and p_walk_in and p_hadir_latihan,5,'K1'),
 (2,p_hadir_tugas and p_swap_pengganti and p_hadir_latihan,3,'K2b'),
 (3,p_hadir_tugas and p_dijadwalkan and p_hadir_latihan,4,'K2a'),
 (4,p_hadir_tugas and p_walk_in,3,'K3b'),
 (5,p_hadir_tugas and p_swap_pengganti,2,'K3c'),
 (6,p_hadir_tugas and p_dijadwalkan,3,'K3a'),
 (7,not p_hadir_tugas and p_dijadwalkan and p_excused,0,'K5'),
 (8,not p_hadir_tugas and p_hadir_latihan and p_dijadwalkan,0,'K4c'),
 (9,not p_hadir_tugas and p_hadir_latihan,2,'K4a'),
 (10,not p_hadir_tugas and p_dijadwalkan,-1,'K6'),
 (11,true,0,null)
 ) v(ord,matches,points,code) where v.matches order by ord limit 1
$$;

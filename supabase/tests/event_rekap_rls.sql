BEGIN;
INSERT INTO auth.users(id,email) VALUES
('00000000-0000-0000-0000-000000000111','rls-member-a@example.invalid'),
('00000000-0000-0000-0000-000000000112','rls-member-b@example.invalid'),
('00000000-0000-0000-0000-000000000113','rls-staff@example.invalid');
INSERT INTO public.users(id,nickname,myid,nama_lengkap,nama_panggilan,email,role,status) VALUES
('00000000-0000-0000-0000-000000000111','rlsmembera','RLSA','Member A','Member A','rls-member-a@example.invalid','Misdinar_Aktif','Active'),
('00000000-0000-0000-0000-000000000112','rlsmemberb','RLSB','Member B','Member B','rls-member-b@example.invalid','Misdinar_Aktif','Active'),
('00000000-0000-0000-0000-000000000113','rlsstaff','RLSS','Staff','Staff','rls-staff@example.invalid','Pengurus','Active');
INSERT INTO public.events(id,nama_event,tipe_event,tanggal_tugas,is_draft) VALUES
('00000000-0000-0000-0000-000000000114','RLS test','Mingguan','2026-09-06',false);
INSERT INTO public.assignments(event_id,user_id,slot_number) VALUES
('00000000-0000-0000-0000-000000000114','00000000-0000-0000-0000-000000000111',1),
('00000000-0000-0000-0000-000000000114','00000000-0000-0000-0000-000000000112',2);
DO $$ BEGIN
  IF has_function_privilege('anon','public.finalize_due_event_rekap()','EXECUTE') OR
     has_function_privilege('authenticated','public.finalize_due_event_rekap()','EXECUTE') OR
     has_function_privilege('authenticated','public.refresh_event_rekap(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'untrusted callers may modify event recap';
  END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000111","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000114') <> 1 THEN
    RAISE EXCEPTION 'member must see only their own event recap';
  END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000113","role":"authenticated"}',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.rekap_poin_acara WHERE event_id='00000000-0000-0000-0000-000000000114') <> 2 THEN
    RAISE EXCEPTION 'staff must see both event recaps';
  END IF;
END $$;
ROLLBACK;

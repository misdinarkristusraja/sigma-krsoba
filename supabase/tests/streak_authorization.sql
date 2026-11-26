BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000000071', 'test-streak-member@example.invalid'),
  ('00000000-0000-0000-0000-000000000072', 'test-streak-staff@example.invalid');
INSERT INTO public.users (id, nickname, myid, nama_lengkap, nama_panggilan, email, role) VALUES
  ('00000000-0000-0000-0000-000000000071', 'teststreakmember', 'STREAK71', 'Test Member', 'Member', 'test-streak-member@example.invalid', 'Misdinar_Aktif'),
  ('00000000-0000-0000-0000-000000000072', 'teststreakstaff', 'STREAK72', 'Test Staff', 'Staff', 'test-streak-staff@example.invalid', 'Pengurus');

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.recalculate_streaks()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anonymous callers can recalculate all streaks';
  END IF;
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000071","role":"authenticated"}', true);
  BEGIN
    PERFORM public.recalculate_streaks();
    RAISE EXCEPTION 'member was allowed to recalculate all streaks';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000072","role":"authenticated"}', true);
  PERFORM public.recalculate_streaks();
END $$;
ROLLBACK;

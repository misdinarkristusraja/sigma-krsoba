CREATE OR REPLACE FUNCTION recalculate_streaks()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user    RECORD;
  v_weeks   DATE[];
  v_streak  INTEGER;
  v_longest INTEGER;
  v_cur     INTEGER;
  v_last_k1 DATE;
  i         INTEGER;
  v_len     INTEGER;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role' AND NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid()
      AND role::text IN ('Administrator', 'Pengurus', 'Pendamping')
  ) THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  FOR v_user IN SELECT id FROM users WHERE status = 'Active' LOOP
    SELECT ARRAY_AGG(DISTINCT week_start ORDER BY week_start)
    INTO v_weeks
    FROM rekap_poin_acara
    WHERE user_id = v_user.id
      AND is_final AND kondisi IN ('K1','K2a','K2b','K3a','K3b','K3c')
      AND week_start <= CURRENT_DATE;

    v_streak := 0; v_longest := 0; v_last_k1 := NULL;

    IF v_weeks IS NOT NULL AND array_length(v_weeks, 1) > 0 THEN
      v_len     := array_length(v_weeks, 1);
      v_last_k1 := v_weeks[v_len];

      -- Count current streak (consecutive weeks backwards from latest)
      v_streak := 1;
      FOR i IN REVERSE v_len - 1 .. 1 LOOP
        IF v_weeks[i + 1] - v_weeks[i] = 7 THEN
          v_streak := v_streak + 1;
        ELSE
          EXIT;
        END IF;
      END LOOP;

      -- Reset streak if latest hadir week is older than 2 weeks ago
      IF v_last_k1 < CURRENT_DATE - 13 THEN
        v_streak := 0;
      END IF;

      -- Count longest streak (all-time)
      v_longest := 1;
      v_cur     := 1;
      FOR i IN 2 .. v_len LOOP
        IF v_weeks[i] - v_weeks[i-1] = 7 THEN
          v_cur := v_cur + 1;
          IF v_cur > v_longest THEN v_longest := v_cur; END IF;
        ELSE
          v_cur := 1;
        END IF;
      END LOOP;
    END IF;

    INSERT INTO streaks (user_id, current_streak, longest_streak, last_k1_week, updated_at)
    VALUES (v_user.id, v_streak, v_longest, v_last_k1, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      current_streak = EXCLUDED.current_streak,
      longest_streak = GREATEST(streaks.longest_streak, EXCLUDED.longest_streak),
      last_k1_week   = EXCLUDED.last_k1_week,
      updated_at     = NOW();
  END LOOP;
END;
$$;


REVOKE ALL ON FUNCTION public.recalculate_streaks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalculate_streaks() TO authenticated, service_role;

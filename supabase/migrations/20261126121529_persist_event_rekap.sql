CREATE TABLE public.rekap_poin_acara (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  is_final boolean NOT NULL DEFAULT false,
  is_dijadwalkan boolean NOT NULL DEFAULT false,
  is_hadir_tugas boolean NOT NULL DEFAULT false,
  is_hadir_latihan boolean NOT NULL DEFAULT false,
  sessions_attended integer NOT NULL DEFAULT 0,
  sessions_required integer NOT NULL DEFAULT 1,
  poin integer,
  kondisi varchar(5),
  last_updated timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(event_id,user_id)
);
CREATE INDEX rekap_acara_user_week ON public.rekap_poin_acara(user_id,week_start);
ALTER TABLE public.rekap_poin_acara ENABLE ROW LEVEL SECURITY;
CREATE POLICY rekap_acara_self ON public.rekap_poin_acara FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY rekap_acara_staff ON public.rekap_poin_acara FOR SELECT TO authenticated USING (public.is_staff());
GRANT SELECT ON public.rekap_poin_acara TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_event_rekap(p_event_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid; v_result jsonb; v_count integer := 0;
BEGIN
  FOR v_user IN
    SELECT a.user_id FROM public.assignments a WHERE a.event_id=p_event_id
    UNION SELECT s.user_id FROM public.scan_records s WHERE s.event_id=p_event_id
    UNION SELECT s.requester_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id
    UNION SELECT s.pengganti_id FROM public.swap_requests s JOIN public.assignments a ON a.id=s.assignment_id WHERE a.event_id=p_event_id AND s.pengganti_id IS NOT NULL
  LOOP
    v_result := public.calculate_event_rekap(p_event_id,v_user,now());
    IF (v_result->>'ok')::boolean THEN
      INSERT INTO public.rekap_poin_acara(event_id,user_id,week_start,is_final,is_dijadwalkan,is_hadir_tugas,is_hadir_latihan,sessions_attended,sessions_required,poin,kondisi)
      VALUES (p_event_id,v_user,(v_result->>'week_start')::date,(v_result->>'final')::boolean,
        (v_result->>'scheduled')::boolean,(v_result->>'hadir_tugas')::boolean,(v_result->>'hadir_latihan')::boolean,
        (v_result->>'sessions_attended')::integer,(v_result->>'sessions_required')::integer,
        (v_result->>'poin')::integer,v_result->>'kondisi')
      ON CONFLICT (event_id,user_id) DO UPDATE SET week_start=EXCLUDED.week_start,is_final=EXCLUDED.is_final,
        is_dijadwalkan=EXCLUDED.is_dijadwalkan,is_hadir_tugas=EXCLUDED.is_hadir_tugas,
        is_hadir_latihan=EXCLUDED.is_hadir_latihan,sessions_attended=EXCLUDED.sessions_attended,
        sessions_required=EXCLUDED.sessions_required,poin=EXCLUDED.poin,kondisi=EXCLUDED.kondisi,last_updated=now();
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_event_rekap(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_event_rekap(uuid) TO service_role;

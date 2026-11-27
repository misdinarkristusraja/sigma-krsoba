CREATE OR REPLACE FUNCTION public.validate_training_before_publish()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  IF NOT NEW.is_draft AND NOT NEW.tanpa_latihan AND NEW.tipe_event::text <> 'Misa_Harian'
    AND (OLD.is_draft OR OLD.tanpa_latihan) THEN
    SELECT count(*) INTO v_count FROM public.event_latihan WHERE event_id=NEW.id;
    IF v_count < (CASE WHEN NEW.tipe_event::text='Mingguan' THEN 1 ELSE NEW.min_sesi_latihan END) THEN
      RAISE EXCEPTION 'Lengkapi sesi latihan beserta jam sebelum mempublikasikan jadwal';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_rekap_from_event_data()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_old_event uuid; v_new_event uuid;
BEGIN
  IF TG_TABLE_NAME = 'events' THEN
    v_new_event := NEW.id;
    IF NEW.is_draft THEN
      DELETE FROM public.rekap_poin_acara WHERE event_id=NEW.id;
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'swap_requests' THEN
    IF TG_OP <> 'INSERT' THEN SELECT event_id INTO v_old_event FROM public.assignments WHERE id=OLD.assignment_id; END IF;
    IF TG_OP <> 'DELETE' THEN SELECT event_id INTO v_new_event FROM public.assignments WHERE id=NEW.assignment_id; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN v_old_event := OLD.event_id; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_event := NEW.event_id; END IF;
  END IF;
  IF v_old_event IS NOT NULL THEN PERFORM public.refresh_event_rekap(v_old_event); END IF;
  IF v_new_event IS NOT NULL AND v_new_event IS DISTINCT FROM v_old_event THEN PERFORM public.refresh_event_rekap(v_new_event); END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_rekap_from_event_data() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER refresh_rekap_assignments AFTER INSERT OR UPDATE OR DELETE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();
CREATE TRIGGER refresh_rekap_scans AFTER INSERT OR UPDATE OR DELETE ON public.scan_records
  FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();
CREATE TRIGGER refresh_rekap_swaps AFTER INSERT OR UPDATE OR DELETE ON public.swap_requests
  FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();
CREATE TRIGGER refresh_rekap_events AFTER UPDATE OF tanggal_tugas, tipe_event, is_draft, min_sesi_latihan ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.refresh_rekap_from_event_data();
